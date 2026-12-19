/* 2AM reviews panel for live.html (2026-12-19). Mega backend /api/2am/admin/* (admin only).
   Three jobs, all one tap each:
     1. Orders: tap "Delivered" when an order arrives. 7 days later its review email appears in the queue.
     2. Review emails ready: read the draft, tap Send (or Skip). Nothing ever sends on its own (Bruce rule 4).
     3. Reviews: approve or reject what buyers wrote. Only approved ones show on the product page.
   Buying-experience stars (from the thank-you page) are private and listed for reading only.
   Everything goes on the page with textContent (never innerHTML): reviews are typed by strangers and
   this page holds the dashboard login token. */
(function () {
  'use strict';

  const el = (tag, text, cls) => {
    const e = document.createElement(tag);
    if (text != null) e.textContent = String(text);
    if (cls) e.className = cls;
    return e;
  };
  const day = (d) => (d ? new Date(d).toLocaleDateString() : '—');
  const stars = (n) => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);

  // Pure (tested): what an order row says.
  function orderLine(o) {
    const what = (o.items || []).map((i) => i.name).join(', ') || '(no items)';
    const state = o.followup === 'sent' ? 'review email sent'
      : o.followup === 'skipped' ? 'review email skipped'
        : o.deliveredAt ? `delivered ${day(o.deliveredAt)}, email ready ${day(new Date(new Date(o.deliveredAt).getTime() + 7 * 864e5))}`
          : 'not delivered yet';
    return `${day(o.createdAt)} · ${what} · ${o.email || 'no email'} · ${state}`;
  }
  // Pure (tested): split reviews into the ones to moderate and the private buying-experience ones.
  function sortReviews(list) {
    const product = (list || []).filter((r) => r.stage === 'week1');
    return {
      pending: product.filter((r) => r.status === 'pending'),
      decided: product.filter((r) => r.status !== 'pending').slice(0, 10),
      checkout: (list || []).filter((r) => r.stage === 'checkout').slice(0, 10),
    };
  }

  function button(label, cls, onClick) {
    const b = el('button', label, `btn ${cls}`);
    b.type = 'button';
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await onClick(); } catch (e) { b.disabled = false; alert(e.status === 503 ? 'Email is not set up on the server.' : 'That did not work. Nothing was changed.'); return; }
      load();
    });
    return b;
  }
  const post = (path) => window.fetchJSON(path, { method: 'POST' });

  function render(panel, data, error) {
    panel.replaceChildren();
    const head = el('div', null, 'panel-head');
    head.appendChild(el('div', '2AM reviews', 'panel-title'));
    panel.appendChild(head);
    if (error) { panel.appendChild(el('p', error, 'err')); return; }
    if (!data) { panel.appendChild(el('div', 'Loading…', 'skel')); return; }

    // 1. Review emails ready to send
    panel.appendChild(el('h3', `Review emails ready (${data.drafts.length})`));
    if (!data.drafts.length) panel.appendChild(el('p', 'None yet. An email shows up here 7 days after you tap Delivered.', 'panel-note'));
    data.drafts.forEach((d) => {
      const box = el('div', null, 'panel-card');
      box.appendChild(el('p', `To: ${d.to} · delivered ${day(d.deliveredAt)}`));
      box.appendChild(el('p', `Subject: ${d.subject}`));
      const body = el('pre', d.text); body.style.whiteSpace = 'pre-wrap';
      box.appendChild(body);
      box.appendChild(button('Send', 'btn-fill', () => post(`/api/2am/admin/review-queue/${d.token}/send`)));
      box.appendChild(button('Skip', 'btn-line', () => post(`/api/2am/admin/review-queue/${d.token}/skip`)));
      panel.appendChild(box);
    });

    // 2. Reviews to approve
    const r = sortReviews(data.reviews);
    panel.appendChild(el('h3', `Reviews to check (${r.pending.length})`));
    if (!r.pending.length) panel.appendChild(el('p', 'Nothing waiting. Only approved reviews show on the product page.', 'panel-note'));
    r.pending.forEach((v) => {
      const box = el('div', null, 'panel-card');
      box.appendChild(el('p', `${stars(v.stars)} · ${v.product_id} · ${v.display_name || 'Verified buyer'} · ${day(v.created_at)}`));
      if (v.body) box.appendChild(el('p', v.body));
      box.appendChild(button('Approve', 'btn-fill', () => post(`/api/2am/admin/reviews/${v.id}/approve`)));
      box.appendChild(button('Reject', 'btn-line', () => post(`/api/2am/admin/reviews/${v.id}/reject`)));
      panel.appendChild(box);
    });

    // 3. Orders: mark delivered
    panel.appendChild(el('h3', 'Orders (tap Delivered when it arrives)'));
    if (!data.orders.length) panel.appendChild(el('p', 'No orders since reviews were switched on.', 'panel-note'));
    data.orders.forEach((o) => {
      const row = el('div', null, 'panel-row');
      row.appendChild(el('span', orderLine(o)));
      if (!o.deliveredAt) row.appendChild(button('Delivered', 'btn-line', () => post(`/api/2am/admin/orders/${o.token}/delivered`)));
      panel.appendChild(row);
    });

    // 4. Private buying-experience stars + recent decisions
    if (r.checkout.length) {
      panel.appendChild(el('h3', 'How buying felt (private, from the thank-you page)'));
      r.checkout.forEach((v) => panel.appendChild(el('p', `${stars(v.stars)} · ${day(v.created_at)}${v.body ? ` · ${v.body}` : ''}`)));
    }
    if (r.decided.length) {
      panel.appendChild(el('h3', 'Recently decided'));
      r.decided.forEach((v) => panel.appendChild(el('p', `${v.status} · ${stars(v.stars)} · ${v.product_id} · ${v.body || ''}`, 'panel-note')));
    }
  }

  async function load() {
    const panel = document.getElementById('shop-reviews-panel');
    if (!panel || typeof window.fetchJSON !== 'function') return;
    render(panel, null);
    try { render(panel, await window.fetchJSON('/api/2am/admin/orders')); }
    catch (e) { render(panel, null, e.status === 404 ? 'Reviews are not on the server yet (backend not deployed).' : 'Could not load reviews.'); }
  }

  if (typeof window !== 'undefined') window.loadShopReviews = load;
  if (typeof module !== 'undefined') module.exports = { orderLine, sortReviews };
})();
