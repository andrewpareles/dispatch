const versions = window.desktop?.versions;
if (versions) {
  document.getElementById("versions").textContent =
    `Electron ${versions.electron} · Chromium ${versions.chrome} · Node ${versions.node}`;
}
