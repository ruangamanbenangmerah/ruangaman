// Parser user-agent ringan (tanpa dependensi). Hanya info teknis kasar: jenis perangkat, OS, browser.
// `ch` = Client Hints yang tersedia tanpa izin pengguna (navigator.userAgentData), boleh kosong.

const WIN_NT = { '10.0': '10/11', '6.3': '8.1', '6.2': '8', '6.1': '7' };

export function parseUA(ua = '', ch = {}) {
  const u = String(ua || '');
  let m;

  // ── browser ──
  let browser = null, browser_ver = null;
  const pick = (name, re) => { const x = re.exec(u); if (x) { browser = name; browser_ver = x[1] || null; return true; } return false; };
  pick('Instagram (in-app)', /Instagram[ /]([\d.]+)/) ||
  pick('Facebook (in-app)', /FBAV\/([\d.]+)/) ||
  (/FBAN|FB_IAB/.test(u) && (browser = 'Facebook (in-app)')) ||
  pick('Line (in-app)', /Line\/([\d.]+)/) ||
  (/musical_ly|BytedanceWebview|TikTok/i.test(u) && (browser = 'TikTok (in-app)')) ||
  pick('Edge', /(?:EdgA?|Edg|EdgiOS)\/([\d.]+)/) ||
  pick('Opera', /OPR\/([\d.]+)/) ||
  pick('Samsung Internet', /SamsungBrowser\/([\d.]+)/) ||
  pick('Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/) ||
  (/; wv\)/.test(u) && (browser = 'Android WebView')) ||
  pick('Chrome', /(?:Chrome|CriOS)\/([\d.]+)/) ||
  pick('Safari', /Version\/([\d.]+).*Safari/);

  // ── OS ──
  let os = null, os_ver = null;
  if ((m = /Windows NT ([\d.]+)/.exec(u))) { os = 'Windows'; os_ver = WIN_NT[m[1]] || m[1]; }
  else if ((m = /Android ([\d.]+)/.exec(u))) { os = 'Android'; os_ver = m[1]; }
  else if ((m = /(?:iPhone OS|CPU OS) ([\d_]+)/.exec(u))) { os = /iPad/.test(u) ? 'iPadOS' : 'iOS'; os_ver = m[1].replace(/_/g, '.'); }
  else if ((m = /Mac OS X ([\d_.]+)/.exec(u))) { os = 'macOS'; os_ver = m[1].replace(/_/g, '.'); }
  else if (/CrOS/.test(u)) os = 'ChromeOS';
  else if (/Linux/.test(u)) os = 'Linux';

  // Client Hints lebih akurat dari UA yang sudah "dikurangi" (Chrome/Edge)
  if (ch && typeof ch.platform === 'string' && ch.platform) {
    const p = ch.platform;
    if (p === 'Windows') {
      const major = parseInt(ch.platform_version, 10);
      os = 'Windows';
      if (Number.isFinite(major)) os_ver = major >= 13 ? '11' : '10';
    } else if (p === 'Android') { os = 'Android'; if (ch.platform_version) os_ver = String(ch.platform_version); }
    else if (p === 'macOS') { os = 'macOS'; if (ch.platform_version) os_ver = String(ch.platform_version); }
    else if (p === 'Chrome OS' || p === 'ChromeOS') os = 'ChromeOS';
    else if (p === 'Linux') os = 'Linux';
  }
  // iPadOS menyamar sebagai Mac di UA; layar sentuh membedakannya
  if (os === 'macOS' && ch && ch.touch === true) os = 'iPadOS';

  // ── jenis perangkat ──
  const tablet = /iPad|Tablet|PlayBook|Silk/.test(u) || os === 'iPadOS' || (/Android/.test(u) && !/Mobile/.test(u));
  const mobile = /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/.test(u) || (ch && ch.mobile === true);
  let device_type = null;
  if (u) {
    if (tablet) device_type = 'tablet';
    else if (mobile) device_type = 'mobile';
    else if (['Windows', 'macOS', 'Linux', 'ChromeOS'].includes(os)) device_type = 'desktop';
    else device_type = 'other';
  }

  const device_model = ch && typeof ch.model === 'string' && ch.model ? ch.model : null;
  return { device_type, os, os_ver, browser, browser_ver, device_model };
}
