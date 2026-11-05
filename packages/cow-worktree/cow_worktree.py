#!/usr/bin/env python3
"""Create git worktrees by copy-on-write cloning an existing worktree.

`git worktree add` already shares the object database between worktrees, but it
still inflates and writes every tracked file from scratch, and it gives you none
of your gitignored files (node_modules, .env, build caches), so you reinstall and
rebuild in every worktree.

On a copy-on-write filesystem (APFS on macOS; btrfs/XFS on Linux) we can instead
clone the source worktree's directory tree in O(metadata): the clone shares data
blocks with the source until either side writes. Git is then used to verify the
clone and fix up whatever differs, so the result is a normal worktree.

    from cow_worktree import create_worktree
    create_worktree("my-feature")                    # new branch off the current HEAD
    create_worktree("existing-branch", "/some/path")  # check out an existing branch

    $ python3 cow_worktree.py my-feature [path] [--base origin/main] [-v]
"""
from __future__ import annotations

import argparse
import ctypes
import errno
import hashlib
import logging
import os
import shutil
import struct
import subprocess
import sys
import time
from pathlib import Path
from typing import Iterable

__all__ = ["create_worktree", "WorktreeError"]

log = logging.getLogger("cow_worktree")


class WorktreeError(RuntimeError):
    pass


class CloneUnsupported(OSError):
    """The filesystem can't CoW-clone between these two paths (e.g. different volumes)."""


# Variables that pin git to one repo/index. If we're invoked from inside a git hook
# they would silently redirect every command below to the wrong worktree.
_GIT_LOCAL_ENV = {
    "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_COMMON_DIR",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX", "GIT_IMPLICIT_WORK_TREE",
}


def _run_git(cwd: str | os.PathLike, *args: str) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items() if k not in _GIT_LOCAL_ENV}
    return subprocess.run(["git", *args], cwd=cwd, env=env, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, encoding="utf-8", errors="surrogateescape")


def _git(cwd: str | os.PathLike, *args: str, check: bool = True) -> str:
    proc = _run_git(cwd, *args)
    if check and proc.returncode != 0:
        raise WorktreeError(f"`git {' '.join(args)}` failed in {cwd}:\n{proc.stderr.strip()}")
    return proc.stdout


def _git_ok(cwd: str | os.PathLike, *args: str) -> bool:
    return _run_git(cwd, *args).returncode == 0


def _warn(msg: str) -> None:
    print(f"cow_worktree: warning: {msg}", file=sys.stderr)


# --------------------------------------------------------------------------- cloning

if sys.platform == "darwin":
    _libc = ctypes.CDLL("/usr/lib/libSystem.B.dylib", use_errno=True)
    _libc.clonefile.argtypes = (ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint32)
    _libc.clonefile.restype = ctypes.c_int
    _CLONE_NOFOLLOW = 0x0001

    def _clone(src: str, dst: str) -> None:
        """APFS clonefile(2): a file, a symlink, or a whole directory tree in one atomic syscall.

        Apple's man page "strongly discourages" cloning directories (recommending
        copyfile(3), which clones file by file). We do it anyway because it's ~15x
        faster on a 60k-file tree (0.4s vs 6s), and because it's atomic we can fall
        back to going file by file if a directory clone ever fails.
        """
        if _libc.clonefile(os.fsencode(src), os.fsencode(dst), _CLONE_NOFOLLOW) != 0:
            err = ctypes.get_errno()
            exc_type = CloneUnsupported if err in (errno.EXDEV, errno.ENOTSUP) else OSError
            raise exc_type(err, os.strerror(err), src)

elif sys.platform.startswith("linux"):

    def _clone(src: str, dst: str) -> None:
        # UNTESTED sketch for btrfs / XFS (reflink=1) / bcachefs / ZFS 2.2+.
        # There is no directory-clone syscall on Linux; cp clones file by file (FICLONE).
        proc = subprocess.run(["cp", "-a", "--reflink=always", "--", src, dst],
                              stderr=subprocess.PIPE, text=True)
        if proc.returncode != 0:
            raise CloneUnsupported(errno.ENOTSUP, proc.stderr.strip(), src)

else:

    def _clone(src: str, dst: str) -> None:
        raise CloneUnsupported(errno.ENOTSUP, "no copy-on-write clone support on this platform", src)


def _clone_tree(src: Path, dst: Path, skip: set[str]) -> None:
    """CoW-clone the contents of `src` into the existing directory `dst`, except `skip`.

    `skip` holds paths relative to `src`. Directories with nothing to skip inside are
    cloned whole; we only descend into directories that contain a skipped path.
    """
    ancestors = {p.rsplit("/", i)[0] for p in skip for i in range(1, p.count("/") + 1)}

    def descend(rel: str) -> None:
        s, d = os.path.join(src, rel), os.path.join(dst, rel)
        if rel:
            os.mkdir(d)
        with os.scandir(s) as it:
            entries = list(it)
        for entry in entries:
            r = f"{rel}/{entry.name}" if rel else entry.name
            if r in skip:
                continue
            is_dir = entry.is_dir(follow_symlinks=False)
            if is_dir and r in ancestors:
                descend(r)
                continue
            try:
                _clone(entry.path, os.path.join(dst, r))
            except CloneUnsupported:
                raise
            except OSError as exc:
                if is_dir:  # directory clones are atomic: nothing was created, so go piecewise
                    descend(r)
                elif not (entry.is_file(follow_symlinks=False) or entry.is_symlink()):
                    _warn(f"not cloning special file {r!r}: {exc.strerror}")  # socket, fifo, ...
                else:
                    raise
        if rel:
            shutil.copystat(s, d, follow_symlinks=False)

    descend("")


# --------------------------------------------------------------------------- index transplant
#
# Git's index caches each file's stat data (ctime, mtime, inode, size, ...) so that
# `git status` can skip hashing files that haven't changed. Clones get new inodes and
# ctimes, so with a fresh index git would have to re-hash every tracked file once --
# with git's collision-detecting SHA-1 that costs more than the clone saves (~3s for
# 320MB here). Instead we copy the source's index and re-point its stat cache at the
# clones, for exactly the entries git itself would consider clean in the source.
# Format reference: https://git-scm.com/docs/index-format

def _read_index_snapshot(path: str) -> tuple[bytes, int] | None:
    """The index bytes plus the index file's mtime (needed for git's "racy clean" rule)."""
    try:
        with open(path, "rb") as f:
            return f.read(), os.fstat(f.fileno()).st_mtime_ns
    except FileNotFoundError:
        return None


def _stat_fields(st: os.stat_result) -> tuple[int, ...]:
    """The index's on-disk stat fields (all truncated to 32 bits), minus mode."""
    m = 0xFFFFFFFF
    return ((st.st_ctime_ns // 10**9) & m, st.st_ctime_ns % 10**9,
            (st.st_mtime_ns // 10**9) & m, st.st_mtime_ns % 10**9,
            st.st_dev & m, st.st_ino & m, st.st_uid & m, st.st_gid & m, st.st_size & m)


def _decode_varint(buf: bytearray, pos: int) -> tuple[int, int]:
    c = buf[pos]
    pos += 1
    val = c & 0x7F
    while c & 0x80:
        c = buf[pos]
        pos += 1
        val = ((val + 1) << 7) | (c & 0x7F)
    return val, pos


_S_IFMT, _S_IFREG, _S_IFLNK = 0o170000, 0o100000, 0o120000


def _transplant_index(snapshot: tuple[bytes, int], src: Path, dst: Path, dst_index: str,
                      hash_name: str) -> tuple[int, int] | None:
    """Write `dst`'s index as a copy of the source's, re-pointing its stat cache at the clones.

    `snapshot` must have been read BEFORE cloning; the source files are lstat'ed now,
    AFTER cloning. An entry is reused only if the source file's stat data still exactly
    matches the index (so it wasn't modified between git recording it and our clone)
    and the entry isn't "racy" (modified in the same instant the index was written).
    That's git's own trust rule, applied more strictly: every field is compared,
    regardless of core.checkStat / core.trustCtime. All other entries get zeroed stat
    data, which forces git to hash those files the next time it looks at them.

    Returns (entries reused, total entries), or None if the index uses a feature this
    doesn't handle (split index, sparse checkout/index, unknown required extension).
    """
    raw, index_mtime_ns = snapshot
    hlen = hashlib.new(hash_name).digest_size
    data = bytearray(raw)
    trailer = bytes(data[-hlen:])
    if data[:4] != b"DIRC" or (any(trailer) and hashlib.new(hash_name, data[:-hlen]).digest() != trailer):
        return None
    version, count = struct.unpack_from(">II", data, 4)
    if version not in (2, 3, 4):
        return None

    src_b, dst_b = os.fsencode(src) + b"/", os.fsencode(dst) + b"/"
    pos, prev_name, reused = 12, b"", 0
    for _ in range(count):
        start = pos
        recorded = struct.unpack_from(">10I", data, pos)  # ctime s/ns, mtime s/ns, dev, ino, mode, uid, gid, size
        mode = recorded[6]
        recorded = recorded[:6] + recorded[7:]
        pos += 40 + hlen
        flags_at = pos
        (flags,) = struct.unpack_from(">H", data, pos)
        pos += 2
        xflags = 0
        if flags & 0x4000:  # extended flags (v3+)
            (xflags,) = struct.unpack_from(">H", data, pos)
            pos += 2
        if version == 4:  # path is prefix-compressed against the previous entry; no padding
            strip, pos = _decode_varint(data, pos)
            end = data.index(0, pos)
            name = prev_name[:len(prev_name) - strip] + bytes(data[pos:end])
            pos = end + 1
        else:  # full path, NUL-padded to a multiple of 8 bytes
            namelen = flags & 0xFFF
            end = data.index(0, pos) if namelen == 0xFFF else pos + namelen
            name = bytes(data[pos:end])
            pos = start + ((end - start + 8) & ~7)
        prev_name = name
        if xflags & 0x4000:  # skip-worktree => sparse checkout; leave it to git
            return None

        new = (0,) * 9
        stage, intent_to_add = (flags >> 12) & 3, xflags & 0x2000
        # recorded size 0 is also how git marks ("smudges") racily-clean entries: never trust it.
        if stage == 0 and not intent_to_add and recorded[-1] and (mode & _S_IFMT) in (_S_IFREG, _S_IFLNK):
            try:
                s, d = os.lstat(src_b + name), os.lstat(dst_b + name)
            except OSError:
                s = d = None
            if (s is not None
                    and _stat_fields(s) == recorded
                    and max(s.st_mtime_ns, s.st_ctime_ns) < index_mtime_ns            # not racy
                    and (s.st_mode & _S_IFMT) == (mode & _S_IFMT)
                    and ((mode & _S_IFMT) == _S_IFLNK or (s.st_mode & 0o100) == (mode & 0o100))
                    and (d.st_mode, d.st_size, d.st_mtime_ns) == (s.st_mode, s.st_size, s.st_mtime_ns)):
                new = _stat_fields(d)
                reused += 1
        struct.pack_into(">6I", data, start, *new[:6])
        struct.pack_into(">3I", data, start + 28, *new[6:])
        if flags & 0x8000:  # drop "assume unchanged" bits, as a fresh checkout would
            struct.pack_into(">H", data, flags_at, flags & ~0x8000)

    out = bytearray(data[:pos])
    end_of_exts = len(data) - hlen
    while pos < end_of_exts:
        sig = bytes(data[pos:pos + 4])
        (ext_size,) = struct.unpack_from(">I", data, pos + 4)
        nxt = pos + 8 + ext_size
        if not b"A" <= sig[:1] <= b"Z":
            return None  # required extension we don't understand (split index "link", sparse "sdir")
        if sig in (b"TREE", b"REUC"):  # cache-tree and resolve-undo are still valid
            out += data[pos:nxt]
        # Everything else is a droppable cache tied to the source worktree
        # (untracked cache, fsmonitor state, entry offset tables).
        pos = nxt
    out += hashlib.new(hash_name, out).digest()

    lock = dst_index + ".lock"  # git's own locking protocol
    with open(lock, "xb") as f:
        f.write(out)
    os.replace(lock, dst_index)
    return reused, count


# --------------------------------------------------------------------------- git helpers

def _worktrees(repo: Path) -> list[tuple[Path, str | None]]:
    """[(path, 'refs/heads/...' or None)] for every registered worktree."""
    out, cur = [], None
    for line in _git(repo, "worktree", "list", "--porcelain", "-z").split("\0"):
        if line.startswith("worktree "):
            cur = [Path(os.path.realpath(line[len("worktree "):])), None]
            out.append(cur)
        elif line.startswith("branch ") and cur is not None:
            cur[1] = line[len("branch "):]
    return [(p, b) for p, b in out]


def _ref_exists(repo: Path, ref: str) -> bool:
    return _git_ok(repo, "rev-parse", "--verify", "--quiet", ref)


def _relative_inside(path: Path, root: Path) -> str | None:
    try:
        rel = path.relative_to(root)
    except ValueError:
        return None
    return rel.as_posix() if rel.parts else None


def _skip_set(src: Path, dest: Path, include_ignored: bool, exclude: Iterable[str]) -> set[str]:
    skip = {".git"}
    # Other worktrees nested inside the source (e.g. .claude/worktrees/*), including dest.
    for wt, _ in _worktrees(src):
        rel = _relative_inside(wt, src)
        if rel:
            skip.add(rel)
    # Submodule checkouts have a `.git` file pointing at the *source's* module dir;
    # leave them empty, exactly like `git worktree add` does.
    if (src / ".gitmodules").is_file():
        out = _git(src, "config", "--file", ".gitmodules", "-z", "--get-regexp", r"\.path$", check=False)
        skip.update(rec.split("\n", 1)[1] for rec in out.split("\0") if "\n" in rec)
    if not include_ignored:
        out = _git(src, "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory")
        skip.update(p.rstrip("/") for p in out.split("\0") if p)
    skip.update(Path(p).as_posix().strip("/") for p in exclude)
    return skip


def _warn_about_virtualenvs(src: Path, skip: set[str]) -> None:
    # A Python virtualenv hardcodes its own absolute path (script shebangs, and the .pth
    # files of editable installs, which `uv sync` / `pip install -e .` create), so a
    # cloned venv silently runs and imports code from the *source* worktree.
    for cfg in src.glob("*/pyvenv.cfg"):
        rel = cfg.parent.name
        # (an untracked-but-not-ignored venv is fine: `git clean` removes it from the clone)
        if rel not in skip and _git_ok(src, "check-ignore", "-q", f"{rel}/"):
            _warn(f"{rel}/ is a Python virtualenv that points back at {cfg.parent}; "
                  f"exclude it (--exclude {rel}) and recreate it in the new worktree")


# --------------------------------------------------------------------------- main entry point

def create_worktree(
    branch: str,
    path: str | os.PathLike | None = None,
    *,
    base: str | None = None,
    source: str | os.PathLike = ".",
    include_ignored: bool = True,
    exclude: Iterable[str] = (),
    timings: dict[str, float] | None = None,
) -> Path:
    """Create a worktree for `branch` by CoW-cloning the worktree at `source`.

    branch:          existing local branch, a branch that exists on exactly one remote
                     (a tracking branch is created), or a new branch name.
    path:            where to put it (default: <main worktree>.worktrees/<branch>, a sibling dir).
    base:            start point for a *new* branch (default: the source worktree's HEAD).
    source:          worktree to clone from (default: the one containing the cwd).
    include_ignored: also clone gitignored files (node_modules, .env, build caches...).
    exclude:         extra paths (relative to the source worktree) not to clone.
    timings:         if given, filled with seconds spent in each phase.

    The result is a normal worktree: tracked files match `branch` exactly, the index
    is fresh, and uncommitted/untracked changes in `source` are NOT carried over.
    Gitignored files ARE carried over (as a snapshot of the source's).
    """
    t = time.perf_counter()

    def lap(name: str) -> None:
        nonlocal t
        now = time.perf_counter()
        if timings is not None:
            timings[name] = timings.get(name, 0.0) + now - t
        t = now

    src = Path(os.path.realpath(_git(source, "rev-parse", "--show-toplevel").strip()))
    src_head = _git(src, "rev-parse", "--verify", "HEAD^{commit}").strip()
    worktrees = _worktrees(src)

    # Resolve what we'll check out *before* doing any work, so failures are cheap.
    local = _ref_exists(src, f"refs/heads/{branch}")
    if local:
        if base is not None:
            raise WorktreeError(f"branch {branch!r} already exists; `base` only applies to new branches")
        for wt, wt_branch in worktrees:
            if wt_branch == f"refs/heads/{branch}":
                raise WorktreeError(f"branch {branch!r} is already checked out at {wt}")
        checkout = ["checkout", "-q", branch]
    else:
        _git(src, "check-ref-format", "--branch", branch)
        remotes = [] if base is not None else _git(
            src, "for-each-ref", "--format=%(refname:short)", f"refs/remotes/*/{branch}").split()
        if len(remotes) == 1:
            checkout = ["checkout", "-q", "-b", branch, "--track", remotes[0]]
        else:
            if base is not None:  # fail fast; but hand git the name so e.g. origin/main sets upstream
                _git(src, "rev-parse", "--verify", f"{base}^{{commit}}")
            checkout = ["checkout", "-q", "-b", branch, base or src_head]

    main_wt = worktrees[0][0]
    dest = Path(path) if path is not None else main_wt.parent / f"{main_wt.name}.worktrees" / branch.replace("/", "-")
    dest = Path(os.path.realpath(dest))
    if dest.exists() and any(dest.iterdir()):
        raise WorktreeError(f"{dest} already exists and is not empty")
    lap("resolve")

    # 1. Register the worktree (HEAD detached at the source's HEAD) without writing any files.
    dest.parent.mkdir(parents=True, exist_ok=True)
    _git(src, "worktree", "add", "-q", "--no-checkout", "--detach", str(dest), src_head)
    try:
        src_index = _git(src, "rev-parse", "--path-format=absolute", "--git-path", "index").strip()
        dst_index = _git(dest, "rev-parse", "--path-format=absolute", "--git-path", "index").strip()
        hash_name = _git(src, "rev-parse", "--show-object-format").strip()
        snapshot = _read_index_snapshot(src_index)  # must be read BEFORE cloning
        lap("worktree add")
        cloned = True
        try:
            # 2. Clone the source's files. Tracked, untracked and ignored files all come
            #    along at this point; the steps below make git's view consistent again.
            skip = _skip_set(src, dest, include_ignored, exclude)
            _warn_about_virtualenvs(src, skip)
            _clone_tree(src, dest, skip)
        except CloneUnsupported as exc:
            _warn(f"copy-on-write cloning unavailable ({exc.strerror}); doing a regular checkout")
            cloned = False
            for child in dest.iterdir():
                if child.name != ".git":
                    shutil.rmtree(child) if child.is_dir() and not child.is_symlink() else child.unlink()
        lap("clone")
        # 3. Build the index. Fast path: the source's index with its stat cache re-pointed
        #    at the clones. Fallback: the source HEAD's tree with an empty stat cache.
        transplanted = None
        if cloned and snapshot is not None:
            transplanted = _transplant_index(snapshot, src, dest, dst_index, hash_name)
        if transplanted is None:
            _git(dest, "read-tree", src_head)
            log.debug("index: built from tree (every tracked file will be hashed once)")
        else:
            log.debug("index: reused cached stat data for %d of %d entries", *transplanted)
        lap("index")
        # Hash whatever the index can't vouch for, so later git commands stay fast.
        _git(dest, "update-index", "-q", "--refresh", check=False)
        lap("refresh")
        # 4. Undo the source's uncommitted changes (only rewrites files that differ) and
        #    drop its untracked files. Ignored files (node_modules, .env, ...) are kept.
        _git(dest, "reset", "-q", "--hard")
        _git(dest, "clean", "-q", "-f", "-f", "-d")
        lap("reset+clean")
        # 5. Move to the requested branch: a normal checkout, so only files that differ
        #    between the source HEAD and the branch are written. Hooks are deferred to
        #    below so that a failing hook can't fail (and tear down) a finished worktree.
        _git(dest, "-c", "core.hooksPath=/dev/null", *checkout)
        lap("checkout")
    except BaseException:
        _git(src, "worktree", "remove", "--force", "--force", str(dest), check=False)
        shutil.rmtree(dest, ignore_errors=True)
        raise

    # Same hook invocation as `git worktree add`: <null oid> <new HEAD> 1. Like git,
    # a failing hook is reported but doesn't undo the worktree.
    new_head = _git(dest, "rev-parse", "HEAD").strip()
    env = {k: v for k, v in os.environ.items() if k not in _GIT_LOCAL_ENV}
    hook = subprocess.run(["git", "hook", "run", "--ignore-missing", "post-checkout", "--",
                           "0" * len(new_head), new_head, "1"], cwd=dest, env=env,
                          stdout=2)  # keep our stdout clean: the CLI prints only the path
    if hook.returncode != 0:
        _warn(f"post-checkout hook exited with status {hook.returncode}")
    lap("hooks")
    return dest


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Create a git worktree by copy-on-write cloning the current one.")
    ap.add_argument("branch", help="existing or new branch name")
    ap.add_argument("path", nargs="?", help="where to create it (default: <repo>.worktrees/<branch>)")
    ap.add_argument("--base", help="start point for a new branch (default: current HEAD)")
    ap.add_argument("--source", default=".", help="worktree to clone from (default: current)")
    ap.add_argument("--no-ignored", action="store_true", help="don't clone gitignored files")
    ap.add_argument("--exclude", action="append", default=[], metavar="PATH",
                    help="path (relative to the source worktree) not to clone; repeatable")
    ap.add_argument("-v", "--verbose", action="store_true", help="print a timing breakdown")
    args = ap.parse_args(argv)
    if args.verbose:
        logging.basicConfig(level=logging.DEBUG, format="  %(message)s", stream=sys.stderr)
    timings: dict[str, float] = {}
    try:
        dest = create_worktree(args.branch, args.path, base=args.base, source=args.source,
                               include_ignored=not args.no_ignored, exclude=args.exclude, timings=timings)
    except WorktreeError as exc:
        print(f"cow_worktree: {exc}", file=sys.stderr)
        return 1
    if args.verbose:
        for name, secs in timings.items():
            print(f"  {name:<12} {secs * 1000:8.1f} ms", file=sys.stderr)
        print(f"  {'total':<12} {sum(timings.values()) * 1000:8.1f} ms", file=sys.stderr)
    print(dest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
