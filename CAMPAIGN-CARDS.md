# Greeting card campaigns and offer redemptions

In **Settings → WhatsApp → New WhatsApp campaign**, choose **Greeting card** instead of **Text template**. Select Onam, Eid, Christmas, Diwali, or Birthday and fill in the offer. The card uses the current branch’s shop name and the logo from **Settings → Business** (when configured). Choose daily birthdays, a festival group, or a custom group. Groups are the existing customer groups, shared within the business.

Preview renders a PNG in the browser and looks up the eligible contact count. Only existing customers with a number and WhatsApp consent count. The queue action stores the same PNG bytes, without a recipient name or phone number on the card itself. If the eligible count changes before queueing, preview again. The history shows cards, offer codes, recipient count, and the existing delivery/read counts. Text campaigns still use their existing template and audience settings.

## Approved templates and delivery

An operator may prepare and queue a card without a configured Meta template; the scheduled sender leaves it queued until the template is available. Before enabling a real send, submit and obtain approval for an appropriate WhatsApp marketing template in `en_US` with an image header and these two positional body parameters, in order:

1. Customer name
2. Offer line

Set the approved template **name**, not numeric ID, in the corresponding non-secret Worker variable: `META_CARD_TEMPLATE_ONAM`, `META_CARD_TEMPLATE_EID`, `META_CARD_TEMPLATE_CHRISTMAS`, `META_CARD_TEMPLATE_DIWALI`, or `META_CARD_TEMPLATE_BIRTHDAY`. Keep the existing Meta account configuration and secrets in the Worker environment, never in source or browser code. Review pending campaigns before configuring templates: the scheduled sender can start delivering queued cards afterward.

The existing dispatcher uploads the stored PNG to the configured WhatsApp phone number's Graph API media endpoint. It then uses the returned media ID as the template’s image-header parameter. The PNG is not published to a public URL. The sender checks consent again immediately before sending, and the existing signed webhooks update history. [Meta's media template example](https://www.postman.com/meta/whatsapp-business-platform/request/2qbotrb/send-message-template-media) describes the payload format.

## Billing and reporting

Use **Offer code (optional)** in **Billing → New bill**. Offer codes are case-insensitive and unique for the branch, at most 24 characters (letters, numbers, hyphen, underscore). Recording a code links the numbered sale to its campaign but does not adjust prices, tax, or discounts. An identical sale retry does not add another redemption. Under **Reports → Campaign offer redemptions**, the selected branch and reporting period restrict the counts and CSV. The report counts redemptions recorded on the original sales; it is not a net sales or returns report.

Local tests simulate Meta media upload, template dispatch, and signed delivery/read callbacks. A real approved Meta template and a consented test recipient are needed to verify handset delivery. No new dependencies are required.
