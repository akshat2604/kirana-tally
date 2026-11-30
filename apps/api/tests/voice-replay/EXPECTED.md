# Voice replay set: expected results (drafts for owner review)

Each case is one logged counter recording (`data/voice-log`, git-ignored). The case file in `cases/` holds the
transcript and the model reply as logged, with real customer names replaced by `CUSTOMER_n`:
`CUSTOMER_1` Avni Jain, `CUSTOMER_2` Avni Jain Savla (also the speech spelling "amni jain sawla"),
`CUSTOMER_3` Mahendra Jain Savla, `CUSTOMER_4` Mahendra ji Jain, `CUSTOMER_5` Adinath Kirana Shop.

Owner marks (30 Nov 2026): `OK` / `IGNORE OWNER CHANGE` -> `status: "confirmed"`; `SKIP` -> `status: "skipped"` (kept, never replayed).
A confirmed case must score 1.0 in `npm test`, except cases marked `"replay": "live"`: their saved AI reply predates the
current prompt and is itself wrong, so only a fresh AI reply (`npm run replay:live`) can pass them; `npm test` reports them.
Draft cases are reported, never failing.
To confirm a case, correct its `expected` block in the JSON (and this list), set `"status": "confirmed"`,
and it must then score 1.0. A `null` total means the price was not spoken and is not checked.
Units and actions are not scored yet.

## 06b97b83-8316-4e3d-b0dd-10607fc88517 OK

Heard: "CUSTOMER_3, 16mm sariya, 5 kgs, price per kg is 5000 rupees. 12mm sariya, price per kg is 2000 rupees, and they need 10 kgs... No, they don't need 10 kgs, they need 6 kgs."

- Party: CUSTOMER_3
- Payment: CASH
- 16mm sariya: 5 Kg @ ₹5000, total ₹25000 (ADD)
- 12mm sariya: 6 Kg @ ₹2000, total ₹12000 (ADD)
- Note: Self-correction in one recording ("10 kgs... no, 6 kgs"): the final state is 6 Kg, so the action is ADD.

## 170e8af9-cdbc-4a59-82c5-280187617bbc OK

Heard: "CUSTOMER_1 pyaj 2 kilo 100 rupaye Vimal 5 kilo 250 rupaye Tansen char 450 rupaye special bidi 10 1215 rupaye"

- Party: CUSTOMER_1
- Payment: CASH
- Pyaj: 2 Kg @ ₹50, total ₹100 (ADD)
- Vimal: 5 Kg @ ₹50, total ₹250 (ADD)
- Tansen: 4 Pcs, total ₹450 (ADD)
- Special bidi: 10 Pcs, total ₹1215 (ADD)

## 17bec5d0-495e-425a-9180-d89b50502627 OK

Heard: "CUSTOMER_5: 2 vimal 430 rupaye, ek katta tansen 5500 rupaye, 2 kilo shakkar 420 rupaye, 2 kilo aloo 520 rupaye, 16 mm sariya 5 kilo price per kg 5000"

- Party: CUSTOMER_5
- Payment: CASH
- Vimal: 2 Pcs @ ₹215, total ₹430 (ADD)
- Tansen: 1 katta, total ₹5500 (ADD)
- Shakkar: 2 Kg @ ₹210, total ₹420 (ADD)
- Aloo: 2 Kg @ ₹260, total ₹520 (ADD)
- 16 mm sariya: 5 Kg @ ₹5000, total ₹25000 (ADD)

## 1a3716c1-0aae-4b94-89f2-ec6c3f8c6578 OK

Heard: "Vimal do tansen do char char saw rupaye"

- Party: none
- Payment: CASH
- Vimal: 2 Pcs, total price not spoken (ADD)
- Tansen: 2 Pcs, total ₹400 (ADD)
- Note: "char char saw rupaye" is read here as ₹400 for the tansen; confirm.

## 235bbcbd-4c60-4d6c-8e76-a4694b2ab25c IGNORE OWNER CHNAGE

Heard: "3 kilo kele 1 kilo kela 50 rupe 2 kilo tarbooj 1 kilo tarbooj 50 rupe 3 kilo shakkar 1 kilo shakkar 30 rupe 2 liter doodh 1 liter doodh 60 rupe 1 kilo paneer 1 kilo paneer 9000 rupe ek 31 dinon"

- Party: Saurabh Patil (owner, 30 Nov: the name at the start of the recording is the customer)
- Payment: CASH
- Kele: 3 Kg @ ₹50, total ₹150 (ADD)
- Tarbooj: 2 Kg @ ₹50, total ₹100 (ADD)
- Shakkar: 3 Kg @ ₹30, total ₹90 (ADD)
- Doodh: 2 Ltr @ ₹60, total ₹120 (ADD)
- Paneer: 1 Kg @ ₹9000, total ₹9000 (ADD)
- Left unused: ek 31 dinon
- Note: The owner finalised this bill differently (voice log label): kele at ₹8.33/Kg (₹24.99), tarbooj as ₹2.5/Kg and ₹50 lines. Confirm which reading is right before confirming this case.

## 28851b11-dd47-45d1-b086-c410e9128dd5 OK

Heard: "CUSTOMER_2 2 kilo lehsun 120 rupaye 2 kilo pyaj 240 rupaye 2 kilo shimla mirch 120 rupaye ek lehenga 50000 rupaye ek saadi 2000 rupaye ek shoes 4000 rupaye ek ticket 2000 rupaye"

- Party: CUSTOMER_2
- Payment: CASH
- Lehsun: 2 Kg, total ₹120 (ADD)
- Pyaj: 2 Kg, total ₹240 (ADD)
- Shimla mirch: 2 Kg, total ₹120 (ADD)
- Lehenga: 1 Pcs, total ₹50000 (ADD)
- Saadi: 1 Pcs, total ₹2000 (ADD)
- Shoes: 1 Pcs, total ₹4000 (ADD)
- Ticket: 1 Pcs, total ₹2000 (ADD)

## 413c826c-fb00-467a-9262-f1988d77704c SKIP

Heard: "aur do sahi hai fair"

- Party: none
- Payment: CASH
- No lines.
- Note: A correction fragment with no item; it must not create a line.

## 439a94af-0f9f-47a1-89b3-ee9df5ee677f SKIP

Heard: "CUSTOMER_1 Vimal 2 chaar suthi, Tansen 2 chaar suti, Shakkar 2 kilo 100, Taj chai patti 1 kilo 520, 60 mm sariya 5 kg, price per kg 1000 rupees"

- Party: CUSTOMER_1
- Payment: CASH
- Vimal: 2 suthi, total price not spoken (ADD)
- Tansen: 2 suti, total price not spoken (ADD)
- Shakkar: 2 Kg @ ₹50, total ₹100 (ADD)
- Taj chai patti: 1 Kg, total ₹520 (ADD)
- 60 mm sariya: 5 Kg @ ₹1000, total ₹5000 (ADD)
- Note: "chaar suthi" / "chaar suti" may mean 4 pieces, not 2; the draft uses 2 as the model heard it.

## 51763b82-f2e0-4c07-a49f-321abb670878 SKIP

Heard: "Ram Ram sa! Vimal do packet Tata namak chhatis rupaye, ek kilo chini pachas rupaye, shakkardochi kilo."

- Party: none
- Payment: CASH
- Vimal: 2 packet, total price not spoken (ADD)
- Tata namak: 1 Pcs, total ₹36 (ADD)
- Chini: 1 Kg, total ₹50 (ADD)
- Shakkar: 2 Kg, total price not spoken (ADD)

## 5d663fb8-098d-471a-bf24-269c648a2630

Heard: "khata mein likh lo..."

- Party: none
- Payment: CREDIT
- No lines.
- Note: No items heard; the sale is on credit (khata).

## 6884a7b8-23c7-4655-befd-f173f99240b3 OK

Heard: "CUSTOMER_4 customer name, 16mm sariya 2 kg price per kg is 5000, 12mm sariya 5 kg price per kg is 2000, sugar loose 2 kg, peda bunni one 200 rupees."

- Party: CUSTOMER_4
- Payment: CASH
- 16mm sariya: 2 Kg @ ₹5000, total ₹10000 (ADD)
- 12mm sariya: 5 Kg @ ₹2000, total ₹10000 (ADD)
- Sugar (Loose Cheeni): 2 Kg, total price not spoken (ADD)
- Peda bunni: 1 Pcs, total ₹200 (ADD)
- Note: Sugar "2 kg" has no price in the recording; expected total not checked.

## 729302ae-95ae-40ee-b6a0-150286a35645 OK

Heard: "rameh ji prasad"

- Party: Ramesh Sharma
- Payment: CASH
- No lines.
- Note: Party only, no items. The party is the demo-seed customer Ramesh Sharma.

## 7aee3e78-acb4-4fe0-a1d2-bebc31c8c3df OK

Heard: "Add 16 mm sariya 12 kg, price per kg is 5000 and add 12 kg sariya 6 pieces and price per pieces is 2000 rupees."

- Party: none
- Payment: CASH
- 16 mm sariya: 12 Kg @ ₹5000, total ₹60000 (ADD)
- Sariya: 6 Pcs @ ₹2000, total ₹12000 (ADD)
- Note: The second line is "12 kg sariya 6 pieces" at ₹2000 per piece; confirm the unit (pieces, not kg).

## c66486c2-a20a-4950-8404-b6726defbeff SKIP

Heard: "CUSTOMER_1 2 kilo aloo 100 rupaye 2 kilo pyaj 500 rupaye 2 liter doodh 500 rupaye ek katta vimal ka 5250 rupaye ek katta baje ka 5050 rupaye"

- Party: CUSTOMER_1
- Payment: CASH
- Aloo: 2 Kg @ ₹50, total ₹100 (ADD)
- Pyaj: 2 Kg @ ₹250, total ₹500 (ADD)
- Doodh: 2 Ltr @ ₹250, total ₹500 (ADD)
- Vimal: 1 katta, total ₹5250 (ADD)
- Baje: 1 katta, total ₹5050 (ADD)

## f08d7d77-fa89-467f-a451-55b4af9fe42f OK

Heard: "Customer CUSTOMER_2, Items 16 mm sariya 5 kg, price per kg is 1200 rupees. Ring 5 kg, price per kg is 200 rupees. Cement 10 bags, price per bag is 500 rupees."

- Party: CUSTOMER_2
- Payment: CASH
- 16 mm sariya: 5 Kg @ ₹1200, total ₹6000 (ADD)
- Ring: 5 Kg @ ₹200, total ₹1000 (ADD)
- Cement: 10 Bag @ ₹500, total ₹5000 (ADD)
