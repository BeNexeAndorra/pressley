// Progressive enhancement only: every page works without this file.
document.documentElement.classList.add('js');

// Show the names of the chosen attachments next to the text button.
for (const input of document.querySelectorAll('[data-file-input]')) {
	const output = document.getElementById(input.dataset.fileInput);
	input.addEventListener('change', () => {
		if (output) output.textContent = Array.from(input.files, (file) => file.name).join(', ');
	});
}

// "Print / Save as PDF" on the monthly report.
for (const button of document.querySelectorAll('[data-print]')) {
	button.addEventListener('click', () => window.print());
}

// "Copy" next to a read-only field (download links on the staff licence page). The text is selected too, as a fallback.
for (const button of document.querySelectorAll('[data-copy]')) {
	const field = document.getElementById(button.dataset.copy);
	button.addEventListener('click', () => field?.select() ?? navigator.clipboard?.writeText(field?.value ?? ''));
}

