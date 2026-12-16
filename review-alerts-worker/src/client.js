// The client's own words and rules. Change these per client; never put email
// addresses or secrets here (this repo is public). Addresses live in Worker
// secrets, see SETUP.md.
//
// Copied from the Umbo review scorer kit's client.json (Dec 2026):
// low_star_replies -> replies.text, rating_only_replies.low -> replies.ratingOnly.
// {first} becomes the reviewer's first name.

export default {
  replies: {
    text: [
      "{first}, thank you for telling us about your visit, and we're sorry it fell short. We take this seriously and would like to hear more, so please reach out to us directly.",
      "Thank you for the honest review, {first}. This isn't the visit we want anyone to have at Umbo, and we'd welcome the chance to talk it through. Please get in touch with us directly.",
      "{first}, we're sorry we missed the mark. Your notes are going straight to our team, and we'd like the chance to make it right. Please reach out to us directly.",
      "We appreciate you taking the time to write this, {first}, and we're sorry the night didn't live up to what you hoped for. We'd really like to hear more, so please get in touch with us directly.",
    ],
    ratingOnly: [
      "Thank you for the rating, {first}. We'd like to know what fell short, so please reach out to us any time.",
      "{first}, we're sorry your visit missed the mark. If you're willing to share what happened, we'd really like to hear it.",
      "Thanks for letting us know, {first}. We want to do better, so please tell us what we could have done differently.",
      "We're sorry we didn't get it right, {first}. Please get in touch and tell us what fell short.",
    ],
  },
  // Words that would flag a 4-5 star review for the owner too. Off for Umbo
  // (Ryan, Dec 9: red flags at 4-5 stars go to the human check, not to Sarah).
  alertOnRedFlags: false,
  redFlags: [
    "scam", "robbed", "food poisoning", "poisoning", "got sick", "made me sick",
    "allergic reaction", "hair in", "bug in", "health department", "racist",
    "discriminat*", "lawsuit", "refund",
  ],
};
