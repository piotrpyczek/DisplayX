const params = new URLSearchParams(location.search);
const kind = params.get('kind');
if (kind === 'error' || kind === 'warning') {
  const icon = document.getElementById('notification-icon');
  icon.classList.add('notification-' + kind);
  icon.textContent = '!';
}
document.getElementById('notification-content').textContent = params.get('content') ?? '';
