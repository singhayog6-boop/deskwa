const DEFAULT_URL = 'http://localhost:3000';

function getBaseUrl() {
  return new Promise((resolve) => {
    chrome.storage.local.get(['deskwaUrl'], (res) => {
      const url = (res && res.deskwaUrl) ? String(res.deskwaUrl).trim().replace(/\/$/, '') : DEFAULT_URL;
      resolve(url || DEFAULT_URL);
    });
  });
}

function setBaseUrl(url) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ deskwaUrl: url }, () => resolve());
  });
}

function setStatus(online, text) {
  const dot = document.getElementById('dot');
  dot.className = 'dot ' + (online ? 'on' : 'off');
  document.getElementById('statusText').textContent = text;
}

function setStats({ sent, spend, contacts, pending }) {
  document.getElementById('sent').textContent = sent;
  document.getElementById('spend').textContent = spend;
  document.getElementById('contacts').textContent = contacts;
  document.getElementById('pending').textContent = pending;
}

async function refresh() {
  const base = await getBaseUrl();
  document.getElementById('urlInput').value = base;
  document.getElementById('err').textContent = '';
  setStatus(false, 'Checking server...');
  try {
    const res = await fetch(`${base}/api/bootstrap`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // Locked state: minimal status only, no contact or message data
    if (data.pinEnabled && !data.adminUnlocked) {
      setStatus(true, `Locked — ${data.businessName || 'DeskWA'} (${data.appMode || 'live'})`);
      setStats({ sent: '-', spend: '-', contacts: '-', pending: '-' });
      document.getElementById('err').textContent = 'Dashboard is PIN-locked. Open DeskWA and enter your PIN to view live stats.';
      return;
    }

    if (data.appMode === 'setup') {
      setStatus(true, `Setup needed — ${data.businessName || 'DeskWA'}`);
      setStats({ sent: '-', spend: '-', contacts: '-', pending: '-' });
      document.getElementById('err').textContent =
        'Open DeskWA and complete the Meta Cloud API setup to see live stats.';
      return;
    }

    const a = data.analytics || {};
    const symbol = data.currencySymbol || '₹';
    setStatus(true, `Online — ${data.businessName || 'DeskWA'} (${data.port || 3000})`);
    setStats({
      sent: String(a.messagesToday?.total ?? 0),
      spend: `${symbol}${Number(a.todaySpendInr ?? 0).toFixed(2)}`,
      contacts: String(a.activeContacts ?? 0),
      pending: String(a.unreadReplies ?? 0),
    });
    // Respect a custom PORT reported by the server when using the default URL
    if (data.port && base === DEFAULT_URL && Number(data.port) !== 3000) {
      const custom = `http://localhost:${data.port}`;
      await setBaseUrl(custom);
      document.getElementById('urlInput').value = custom;
    }
  } catch (e) {
    setStatus(false, 'Offline — start DeskWA on this computer');
    setStats({ sent: '-', spend: '-', contacts: '-', pending: '-' });
    document.getElementById('err').textContent = 'Could not reach the local dashboard. Run RUN-DESKWA.bat first.';
  }
}

document.getElementById('openBtn').addEventListener('click', async () => {
  const base = await getBaseUrl();
  chrome.tabs.create({ url: base });
});

document.getElementById('refreshBtn').addEventListener('click', refresh);

document.getElementById('saveUrl').addEventListener('click', async () => {
  let url = document.getElementById('urlInput').value.trim().replace(/\/$/, '');
  if (!url) url = DEFAULT_URL;
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
  await setBaseUrl(url);
  refresh();
});

refresh();
