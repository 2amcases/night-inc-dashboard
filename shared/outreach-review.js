// Generated from outreach-review.vey.
const controls = document.getElementById("outreach-controls");
const notice = document.getElementById("outreach-notice");
const preview = document.getElementById("outreach-preview");
const list = document.getElementById("outreach-drafts");
const detail = document.getElementById("outreach-detail");
const approve = document.getElementById("outreach-approve");
const base = "/api/outreach-review";
let selected = null;
function clearDetail() {
  selected = null;
  detail.hidden = true;
  approve.disabled = true;
  for (const id of ["subject", "recipient", "state", "text", "facts"]) {
    document.getElementById("outreach-" + id).textContent = "";
  }
}
window.addEventListener("dashboard-auth-required", () => {
  clearDetail();
  list.replaceChildren();
  preview.textContent = "";
  notice.textContent = "";
});
async function runReview(action) {
  const session = sessionStorage.getItem(TOKEN_KEY);
  if (controls.disabled || !session) {
    return;
  }
  controls.disabled = true;
  notice.textContent = "Loading outreach review…";
  const current = () => sessionStorage.getItem(TOKEN_KEY) === session;
  try {
    await action(current);
  } catch (error) {
    if (current()) {
      notice.textContent = error.status === 404 || error.status === 503 ? "Outreach review is unavailable." : "The request failed. Reload the queue before trying again.";
    }
  } finally {
    controls.disabled = false;
  }
}
async function showDraft(id, current) {
  clearDetail();
  const row = await fetchJSON(base + "/drafts/" + encodeURIComponent(id));
  if (!current()) {
    return;
  }
  document.getElementById("outreach-subject").textContent = row.draft.subject;
  document.getElementById("outreach-recipient").textContent = "Recipient: " + row.recipient;
  document.getElementById("outreach-state").textContent = row.eligibility + " · " + row.approvalStatus;
  document.getElementById("outreach-text").textContent = row.draft.text;
  document.getElementById("outreach-facts").textContent = JSON.stringify(row.facts, null, 2);
  detail.hidden = false;
  if (row.eligibility === "eligible" && row.approvalStatus !== "approved") {
    selected = { id, token: row.reviewToken };
    approve.disabled = false;
  }
  notice.textContent = "Draft loaded.";
}
document.getElementById("outreach-load").addEventListener("click", () => runReview(async current => {
  clearDetail();
  list.replaceChildren();
  preview.textContent = "";
  const [queue, counts] = await Promise.all([fetchJSON(base + "/drafts"), fetchJSON(base + "/backfill-preview")]);
  if (!current()) {
    return;
  }
  const twoAm = counts.twoAm;
  const matched = twoAm.matchedEligible ?? 0;
  preview.textContent = "2AM: " + twoAm.candidate_contacts + " signup candidates. " + matched + " matched eligible drafts. " + (twoAm.unmatched ?? twoAm.candidate_contacts) + " unmatched. " + (twoAm.holds?.ambiguousIdentity ?? 0) + " ambiguous. " + (twoAm.holds?.needsEvidenceOrReview ?? 0) + " need evidence or review. BetterMade Android: awaiting an attributed source.";
  for (const row of queue.drafts) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-line";
    button.textContent = row.campaign + " · " + row.id + " · " + row.status;
    button.addEventListener("click", () => runReview(current => showDraft(row.id, current)));
    item.append(button);
    list.append(item);
  }
  notice.textContent = queue.drafts.length ? "Choose a draft to review." : "No drafts in the queue.";
}));
approve.addEventListener("click", () => runReview(async current => {
  if (!selected) {
    return;
  }
  const { id, token } = selected;
  selected = null;
  approve.disabled = true;
  try {
    await fetchJSON(base + "/drafts/" + encodeURIComponent(id) + "/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reviewToken: token }) });
  } catch (error) {
    if (!current()) {
      return;
    }
    if (error.status !== 409 && error.status !== 422) {
      throw error;
    }
    await showDraft(id, current);
    if (current()) {
      notice.textContent = "The draft or eligibility changed. Review the current details.";
    }
    return;
  }
  if (!current()) {
    return;
  }
  await showDraft(id, current);
  if (current()) {
    notice.textContent = "Draft approval recorded.";
  }
}));
