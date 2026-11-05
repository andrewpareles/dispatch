"""Correctness tests for cow_worktree.  Run:  python3 -m unittest discover -s tests -v"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import cow_worktree  # noqa: E402
from cow_worktree import WorktreeError, create_worktree  # noqa: E402


def git(cwd, *args, check=True) -> str:
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL="/dev/null", GIT_CONFIG_NOSYSTEM="1",  # isolate from the user's config
               GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@example.com",
               GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@example.com")
    p = subprocess.run(["git", *args], cwd=cwd, env=env, capture_output=True, text=True)
    if check and p.returncode != 0:
        raise AssertionError(f"git {args} failed: {p.stderr}")
    return p.stdout


def blob_oid(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


class CowWorktreeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(os.path.realpath(tempfile.mkdtemp(prefix="cowwt-")))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        # Keep the user's global/system git config out of the code under test as well.
        patcher = mock.patch.dict(os.environ, {"GIT_CONFIG_GLOBAL": "/dev/null", "GIT_CONFIG_NOSYSTEM": "1"})
        patcher.start()
        self.addCleanup(patcher.stop)
        self.repo = self.tmp / "repo"
        self._make_repo(self.repo)

    # ------------------------------------------------------------------ fixtures

    def _make_repo(self, repo: Path) -> None:
        files = {
            "README.md": b"# hello\n",
            "src/app.py": b"print('app')\n" * 50,
            "src/util/helpers.py": b"def helper():\n    return 42\n",
            "bin/run.sh": b"#!/bin/sh\necho run\n",
            "empty.txt": b"",
            "dir with space/file name.txt": b"spaces\n",
            "café/naïve.txt": "unicode ✓\n".encode(),
            ".gitignore": b"node_modules/\n.env\nbuild/\n",
        }
        repo.mkdir(parents=True)
        git(repo, "init", "-q", "-b", "main")
        for rel, data in files.items():
            p = repo / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(data)
        (repo / "bin/run.sh").chmod(0o755)
        os.symlink("src/app.py", repo / "app-link")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "initial")

        git(repo, "checkout", "-q", "-b", "feature")
        (repo / "src/app.py").write_bytes(b"print('feature')\n")
        (repo / "src/util/helpers.py").unlink()
        (repo / "new").mkdir()
        (repo / "new/feature.py").write_bytes(b"FEATURE = True\n")
        (repo / "bin/run.sh").chmod(0o644)
        (repo / "app-link").unlink()
        os.symlink("README.md", repo / "app-link")
        git(repo, "add", "-A")
        git(repo, "commit", "-q", "-m", "feature")
        git(repo, "checkout", "-q", "main")

        # Ignored state that a plain `git worktree add` would not give you.
        (repo / "node_modules/pkg").mkdir(parents=True)
        (repo / "node_modules/pkg/index.js").write_bytes(b"module.exports = 1\n")
        (repo / ".env").write_bytes(b"SECRET=1\n")
        (repo / "build").mkdir()
        (repo / "build/out.o").write_bytes(os.urandom(4096))
        git(repo, "status")  # refresh the index, as any real workflow would have

    # ------------------------------------------------------------------ assertions

    def assertMatchesCommit(self, wt: Path, commit: str) -> None:
        """Independently verify every tracked file against the commit, and that git agrees."""
        records = [r for r in git(wt, "ls-tree", "-r", "-z", commit).split("\0") if r]
        for rec in records:
            meta, path = rec.split("\t", 1)
            mode, _, oid = meta.split()
            p = wt / path
            if mode == "120000":
                self.assertTrue(p.is_symlink(), path)
                data = os.readlink(p).encode()
            elif mode == "160000":
                continue
            else:
                self.assertFalse(p.is_symlink(), path)
                data = p.read_bytes()
                self.assertEqual(bool(p.stat().st_mode & 0o100), mode == "100755", f"exec bit of {path}")
            self.assertEqual(blob_oid(data), oid, f"content of {path}")
        self.assertEqual(git(wt, "rev-parse", "HEAD").strip(), git(wt, "rev-parse", commit).strip())
        self.assertEqual(git(wt, "status", "--porcelain", "--untracked-files=all"), "", "worktree not clean")
        self.assertEqual(git(wt, "diff-files", "--name-only"), "", "index stat cache is stale")

    def create(self, branch, path=None, **kw) -> Path:
        dest = create_worktree(branch, path or self.tmp / "wts" / branch, source=self.repo, **kw)
        self.assertEqual(git(self.repo, "worktree", "list", "--porcelain").count(f"worktree {dest}\n"), 1)
        return dest

    # ------------------------------------------------------------------ tests

    def test_new_branch_is_clean_complete_and_keeps_ignored_files(self):
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/topic")
        for rel in ["node_modules/pkg/index.js", ".env", "build/out.o"]:
            self.assertEqual((wt / rel).read_bytes(), (self.repo / rel).read_bytes(), rel)
        # mtimes survive, so mtime-based build caches (make, cargo, tsc --incremental...) stay warm
        self.assertEqual((wt / "src/app.py").stat().st_mtime_ns, (self.repo / "src/app.py").stat().st_mtime_ns)
        # every entry's stat data was reused (except empty.txt: size-0 entries are always
        # re-verified, since git uses size 0 to mark "racily clean" entries), so no file was hashed
        self.assertIn("reused cached stat data for 8 of 9 entries", "\n".join(logs.output))

    def test_clones_are_independent_copies(self):
        wt = self.create("topic")
        (wt / "src/app.py").write_bytes(b"changed in worktree\n")
        (wt / "node_modules/pkg/index.js").write_bytes(b"patched dep\n")
        self.assertEqual((self.repo / "src/app.py").read_bytes(), b"print('app')\n" * 50)
        self.assertEqual((self.repo / "node_modules/pkg/index.js").read_bytes(), b"module.exports = 1\n")
        (self.repo / "README.md").write_bytes(b"changed in source\n")
        self.assertEqual((wt / "README.md").read_bytes(), b"# hello\n")

    def test_uncommitted_and_untracked_source_state_does_not_leak(self):
        r = self.repo
        (r / "README.md").write_bytes(b"unstaged edit\n")
        (r / "src/app.py").write_bytes(b"staged edit\n")
        git(r, "add", "src/app.py")
        (r / "staged_new.txt").write_bytes(b"new\n")
        git(r, "add", "staged_new.txt")
        (r / "intent.txt").write_bytes(b"i-t-a\n")
        git(r, "add", "-N", "intent.txt")
        (r / "untracked.txt").write_bytes(b"junk\n")
        (r / "untracked_dir/deep").mkdir(parents=True)
        (r / "untracked_dir/deep/x").write_bytes(b"junk\n")
        (r / "src/util/helpers.py").unlink()
        (r / "bin/run.sh").chmod(0o644)
        before = git(r, "status", "--porcelain")

        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        for junk in ["staged_new.txt", "intent.txt", "untracked.txt", "untracked_dir"]:
            self.assertFalse((wt / junk).exists(), junk)
        self.assertTrue((wt / ".env").exists())
        self.assertEqual(git(r, "status", "--porcelain"), before, "source worktree was modified")

    def test_existing_branch_with_different_content(self):
        wt = self.create("feature")
        self.assertMatchesCommit(wt, "feature")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/feature")
        self.assertFalse((wt / "src/util/helpers.py").exists())
        self.assertTrue((wt / "node_modules/pkg/index.js").exists())

    def test_new_branch_from_base(self):
        wt = self.create("from-feature", base="feature")
        self.assertMatchesCommit(wt, "feature")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/from-feature")

    def test_branch_checked_out_elsewhere_fails_before_doing_anything(self):
        before = git(self.repo, "worktree", "list", "--porcelain")
        with self.assertRaisesRegex(WorktreeError, "already checked out"):
            create_worktree("main", self.tmp / "wts/main", source=self.repo)
        self.assertFalse((self.tmp / "wts/main").exists())
        self.assertEqual(git(self.repo, "worktree", "list", "--porcelain"), before)

    def test_failure_midway_cleans_up(self):
        before = git(self.repo, "worktree", "list", "--porcelain")
        with mock.patch.object(cow_worktree, "_clone_tree", side_effect=RuntimeError("boom")):
            with self.assertRaisesRegex(RuntimeError, "boom"):
                create_worktree("topic", self.tmp / "wts/topic", source=self.repo)
        self.assertFalse((self.tmp / "wts/topic").exists())
        self.assertEqual(git(self.repo, "worktree", "list", "--porcelain"), before)
        self.assertEqual(git(self.repo, "branch", "--list", "topic"), "")

    def test_nested_worktrees_are_not_cloned(self):
        # Like Claude Code's .claude/worktrees/<name>, or a dest inside the source.
        git(self.repo, "worktree", "add", "-q", ".claude/worktrees/other", "-b", "other")
        wt = self.create("topic", self.repo / ".worktrees/topic")
        self.assertFalse((wt / ".claude/worktrees/other").exists())
        self.assertFalse((wt / ".worktrees").exists())
        self.assertEqual(git(wt, "status", "--porcelain", "--untracked-files=all"), "")

    def test_remote_branch_gets_a_tracking_branch(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        self.repo = clone  # create() clones from self.repo
        wt = self.create("feature")
        self.assertMatchesCommit(wt, "origin/feature")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "feature@{upstream}").strip(), "origin/feature")

    def test_remote_base_sets_upstream(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        self.repo = clone
        wt = self.create("mine", base="origin/feature")
        self.assertMatchesCommit(wt, "origin/feature")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "mine@{upstream}").strip(), "origin/feature")

    def test_warns_about_cloning_a_virtualenv(self):
        (self.repo / ".git/info/exclude").write_text(".venv/\n")
        (self.repo / ".venv/bin").mkdir(parents=True)
        (self.repo / ".venv/pyvenv.cfg").write_text("home = /usr/bin\n")
        with mock.patch.object(cow_worktree, "_warn") as warn:
            self.create("topic")
        self.assertIn(".venv/ is a Python virtualenv", warn.call_args.args[0])
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic2", exclude=[".venv"])
        warn.assert_not_called()
        self.assertFalse((wt / ".venv").exists())

    def test_without_ignored_files(self):
        wt = self.create("topic", include_ignored=False)
        self.assertMatchesCommit(wt, "main")
        for rel in ["node_modules", ".env", "build"]:
            self.assertFalse((wt / rel).exists(), rel)

    def test_index_v4(self):
        git(self.repo, "update-index", "--index-version", "4")
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("reused cached stat data for 8 of 9 entries", "\n".join(logs.output))

    def test_stat_preserving_modification_is_caught(self):
        # Same size, mtime put back: only ctime/inode reveal the edit. (git with
        # core.checkStat=minimal would be fooled; the transplant must not be.)
        p = self.repo / "README.md"
        st = p.stat()
        p.write_bytes(b"# HELLO\n")
        os.utime(p, ns=(st.st_atime_ns, st.st_mtime_ns))
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("reused cached stat data for 7 of 9 entries", "\n".join(logs.output))

    def test_racy_entries_are_not_trusted(self):
        # Pretend the index was written before the files were last touched: every entry is
        # "racily clean" and must be re-verified by hashing rather than reused.
        index = self.repo / ".git/index"
        os.utime(index, ns=(0, 10**9))
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("reused cached stat data for 0 of 9 entries", "\n".join(logs.output))

    def test_split_index_falls_back_to_hashing(self):
        git(self.repo, "update-index", "--split-index")
        with self.assertLogs("cow_worktree", "DEBUG") as logs:
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertIn("built from tree", "\n".join(logs.output))

    def test_submodules_are_left_uninitialized(self):
        sub = self.tmp / "sub"
        git(self.tmp, "init", "-q", "-b", "main", str(sub))
        (sub / "f.txt").write_text("sub\n")
        git(sub, "add", "-A")
        git(sub, "commit", "-q", "-m", "sub")
        git(self.repo, "-c", "protocol.file.allow=always", "submodule", "add", "-q", str(sub), "vendor/sub")
        git(self.repo, "commit", "-q", "-m", "add submodule")
        wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(list((wt / "vendor/sub").iterdir()), [])  # same as `git worktree add`

    def test_post_checkout_hook_runs_once_like_git_worktree_add(self):
        hook = self.repo / ".git/hooks/post-checkout"
        log = self.tmp / "hook.log"
        hook.write_text(f'#!/bin/sh\necho "$@ $(git rev-parse --show-toplevel)" >> "{log}"\nexit 3\n')
        hook.chmod(0o755)
        with mock.patch.object(cow_worktree, "_warn") as warn:
            wt = self.create("topic")
        head = git(self.repo, "rev-parse", "main").strip()
        self.assertEqual(log.read_text(), f"{'0' * 40} {head} 1 {wt}\n")
        self.assertIn("post-checkout hook exited with status 3", warn.call_args.args[0])
        self.assertMatchesCommit(wt, "main")  # a failing hook doesn't undo the worktree

    def test_ignores_git_env_vars_from_hooks(self):
        with mock.patch.dict(os.environ, {"GIT_DIR": str(self.repo / ".git"), "GIT_INDEX_FILE": "/nonexistent"}):
            wt = self.create("topic")
        self.assertMatchesCommit(wt, "main")

    # ------------------------------------------------------------------ Claude Code hook adapter

    HOOK = Path(__file__).resolve().parent.parent / "claude_worktree_hook.py"

    def run_hook(self, cmd: str, event: dict, *extra: str, cwd=None) -> subprocess.CompletedProcess:
        payload = {"session_id": "abc123", "transcript_path": "/dev/null", "cwd": str(cwd or self.repo),
                   "hook_event_name": "WorktreeCreate" if cmd == "create" else "WorktreeRemove", **event}
        return subprocess.run([sys.executable, str(self.HOOK), cmd, *extra], input=json.dumps(payload),
                              capture_output=True, text=True, cwd=cwd or self.repo)

    def test_claude_hook_create_reopen_and_remove(self):
        res = self.run_hook("create", {"name": "bold-oak-a3f2"})
        self.assertEqual(res.returncode, 0, res.stderr)
        wt = self.repo / ".claude/worktrees/bold-oak-a3f2"
        self.assertEqual(res.stdout, f"{wt}\n")  # the path and nothing else on stdout
        self.assertMatchesCommit(wt, "main")
        self.assertEqual(git(wt, "symbolic-ref", "HEAD").strip(), "refs/heads/worktree-bold-oak-a3f2")
        self.assertTrue((wt / ".env").exists())

        again = self.run_hook("create", {"name": "bold-oak-a3f2"})
        self.assertEqual((again.returncode, again.stdout), (0, f"{wt}\n"))

        res = self.run_hook("remove", {"worktree_path": str(wt)})
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(wt.exists())
        self.assertEqual(git(self.repo, "branch", "--list", "worktree-bold-oak-a3f2"), "")

    def test_claude_hook_remove_keeps_a_branch_with_unique_commits(self):
        wt = Path(self.run_hook("create", {"name": "keep-me"}).stdout.strip())
        (wt / "work.txt").write_text("precious\n")
        git(wt, "add", "work.txt")
        git(wt, "commit", "-q", "-m", "work")
        res = self.run_hook("remove", {"worktree_path": str(wt)})
        self.assertEqual(res.returncode, 0, res.stderr)
        self.assertFalse(wt.exists())
        self.assertIn("kept branch worktree-keep-me", res.stderr)
        self.assertNotEqual(git(self.repo, "branch", "--list", "worktree-keep-me"), "")

    def test_claude_hook_branches_from_origin_head_without_tracking_it(self):
        clone = self.tmp / "clone"
        git(self.tmp, "clone", "-q", str(self.repo), str(clone))
        (clone / "local.txt").write_text("unpushed\n")
        git(clone, "add", "local.txt")
        git(clone, "commit", "-q", "-m", "local only")
        wt = Path(self.run_hook("create", {"name": "fresh"}, cwd=clone).stdout.strip())
        self.assertMatchesCommit(wt, "origin/main")
        self.assertEqual(git(wt, "rev-parse", "--abbrev-ref", "@{upstream}", check=False), "")
        head = Path(self.run_hook("create", {"name": "head"}, "--base-ref", "head", cwd=clone).stdout.strip())
        self.assertMatchesCommit(head, "main")

    def test_claude_hook_refuses_bad_input(self):
        res = self.run_hook("create", {"name": "../escape"})
        self.assertEqual(res.returncode, 1)
        self.assertFalse((self.repo / ".claude").exists())
        outside = self.tmp / "not-a-worktree"
        outside.mkdir()
        res = self.run_hook("remove", {"worktree_path": str(outside)})
        self.assertEqual(res.returncode, 1)
        self.assertTrue(outside.exists())


if __name__ == "__main__":
    unittest.main()
