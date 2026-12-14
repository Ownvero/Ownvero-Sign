# Demonstration businesses

Use a fresh isolated installation with synthetic data and no external email, webhooks, identity provider or payment credentials. Keep the following examples inside the test installation. These are fictional businesses. All wording requires review.

## Larch Print Co · Quotation

Mia Grey needs Elm Gallery to approve the print run before booking production. From **Templates → Quotation**, enter the following details.

| Field | Example |
|---|---|
| Signer | Jamie Reed · jamie@example.org |
| Client | Elm Gallery |
| Reference | EG-047 |
| Quotation valid through | 2030-02-08 |
| Delivery date | 2030-03-15 |
| Payment terms in days | 14 |
| Description of work | Print and deliver 400 exhibition catalogues on recycled stock. |
| Quoted price | GBP 1475.50 |

First try a delivery date of 1 February. The form should require a correction before it opens a draft. Check that the corrected quotation shows the price once as a charge and includes the right client and deadline. Opening a draft sends nothing. The automated demonstration is in [the quotation browser test](../tests/templates.spec.ts).

## Rainwell Talent · Recruitment assignment

Rainwell is recruiting for a customer support team. Choose **Recruitment assignment**. The client is Moss Harbour Foods, represented by Saira Ali at saira@example.org. Use the position **Customer support lead**, the criteria **experience coaching a multilingual service team and managing seasonal demand**, a shortlist date of 18 March 2030, a 30-day payment period and a placement fee of GBP 3900. Check the trigger for payment and confirm candidate data is absent from the agreement. Add an internal reviewer and verify that the signer cannot act before approval and release.

## Prospect Field Services · Renewal agreement

Prospect maintains bird surveys for Riverside Habitat Trust. Choose **Renewal agreement** and use Jo Morgan at jo@example.org. Enter **RHT-24 field survey services**, the period 1 January through 31 December 2031, **GBP 650 per monthly visit, invoiced in arrears**, a 60-day review period and **Jo Morgan, jo@example.org** for notices. Check that the dates and notice period appear in **Terms**. Review the charge wording separately from the tracked value. Use **Pricing** to represent monthly visits if a price table is needed.

This template prepares a fresh draft. To retain a link to an existing completed agreement, start the renewal from that agreement instead. Compare it with the original before signing and confirm that the prior file remains unchanged.
