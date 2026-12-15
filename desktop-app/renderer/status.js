async function loadStatus() {
  try {
    const status = await window.electronAPI.getStatus();
    document.getElementById('state').textContent = status.isMonitoring ? 'Monitoring active' : 'Monitoring paused';
    document.getElementById('message').textContent = status.isMonitoring
      ? 'Monitoring and screenshot capture are running in the background.'
      : 'Monitoring is currently paused.';
    document.getElementById('user').textContent = status.userName ? `Signed in: ${status.userName}` : '';
  } catch {
    document.getElementById('state').textContent = 'Status unavailable';
  }
}

loadStatus();
