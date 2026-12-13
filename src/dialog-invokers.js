// Older webviews only need the show-modal command used by Help and Settings.
for (const button of document.querySelectorAll('button[command="show-modal"][commandfor]')) {
  const dialog = document.getElementById(button.getAttribute('commandfor'));
  button.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
  });
}
