// Points the download buttons straight at the files of the latest release.
// Without JavaScript, or if the GitHub API is unreachable, every link keeps
// going to the latest release page.
(function () {
  var RELEASE_API = 'https://api.github.com/repos/DamnedMe/Ideal/releases/latest';

  function detectOs() {
    var p = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '';
    var ua = navigator.userAgent || '';
    var s = (p + ' ' + ua).toLowerCase();
    if (s.indexOf('win') !== -1) return 'windows';
    if (s.indexOf('mac') !== -1 && !/iphone|ipad/.test(s)) return 'mac';
    if (s.indexOf('linux') !== -1 && s.indexOf('android') === -1) return 'linux';
    return null;
  }

  // prefix (optional) picks one file among several with the same extension,
  // e.g. Ideal-Setup-x.y.z.exe and not Ideal-Package-x.y.z.exe (the auto-update package)
  function findAsset(assets, ext, prefix) {
    for (var i = 0; i < assets.length; i++) {
      var n = assets[i].name;
      if (prefix && n.indexOf(prefix) !== 0) continue;
      if (n.slice(-ext.length - 1).toLowerCase() === '.' + ext.toLowerCase()) return assets[i];
    }
    return null;
  }

  var os = detectOs();
  // On an Android phone the companion app is the useful download
  if (/android/i.test(navigator.userAgent || '')) {
    document.getElementById('eco-download').classList.add('platform--current');
  }
  var labels = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
  var hero = document.getElementById('hero-download');
  if (os) {
    hero.textContent = 'Download for ' + labels[os];
    var card = document.querySelector('.platform[data-os="' + os + '"]');
    if (card) card.classList.add('platform--current');
  }

  fetch(RELEASE_API, { headers: { Accept: 'application/vnd.github+json' } })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
    .then(function (release) {
      var assets = release.assets || [];
      document.querySelectorAll('.platform').forEach(function (el) {
        var a = findAsset(assets, el.getAttribute('data-asset'), el.getAttribute('data-prefix'));
        if (!a) return;
        el.href = a.browser_download_url;
        var file = el.querySelector('.file');
        if (file) file.textContent = a.name;
        if (el.getAttribute('data-os') === os) hero.href = a.browser_download_url;
      });
      var v = release.tag_name;
      if (v) {
        var date = release.published_at ? new Date(release.published_at).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' }) : '';
        document.getElementById('download-version').textContent =
          'Latest version ' + v + (date ? ', released ' + date : '') + '. Built by GitHub Actions from the public source; the app updates itself.';
        document.getElementById('hero-meta').textContent = v + ' · MIT licensed · no account, no telemetry';
      }
    })
    .catch(function () { /* keep the release-page links */ });
})();
