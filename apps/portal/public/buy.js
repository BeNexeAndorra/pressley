// Order pages only (loaded by the "shop" layout). Progressive enhancement:
// the form and the order page work without it.

// Copy a value shown on the order page (IBAN, amount, reference) and confirm on the button.
for (const button of document.querySelectorAll('[data-copy-text]')) {
	const label = button.textContent;
	button.addEventListener('click', async () => {
		try {
			await navigator.clipboard.writeText(button.dataset.copyText ?? '');
		} catch {
			return;
		}
		button.textContent = button.dataset.copied ?? label;
		button.classList.add('is-copied');
		setTimeout(() => {
			button.textContent = label;
			button.classList.remove('is-copied');
		}, 2000);
	});
}

// Order form: keep the summary beside the form in step with the chosen plan and payment.
const buyForm = document.querySelector('.buy-form');
if (buyForm) {
	const set = (name, value) => {
		const target = buyForm.querySelector(`[data-summary="${name}"]`);
		if (target && value) target.textContent = value;
	};
	const sync = () => {
		const offer = buyForm.querySelector('input[name="offer"]:checked');
		if (offer) {
			set('name', offer.dataset.name);
			set('sites', offer.dataset.sites);
			set('term', offer.dataset.term);
			set('price', offer.dataset.price);
		}
		const method = buyForm.querySelector('input[name="method"]:checked');
		if (method) set('method', method.dataset.label);
	};
	buyForm.addEventListener('change', sync);
	sync();
}
