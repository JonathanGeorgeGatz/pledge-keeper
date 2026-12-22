THE PLEDGE KEEPER — free giveaway from "Build It With AI" (Episode 58)

December is when pledged money moves — and when a year-end report can count thousands
of dollars twice. This tool reads your pledge list and your payment processor's gifts
export and judges every pledge against its own schedule: stalled monthly gifts (usually
an expired card), pledges that never started, donors still being charged after they
cancelled, money the charity owes back — and the processor's weekly batch deposits
parked where they belong, never booked as generosity.

WHAT'S IN THIS FOLDER
- tool.html .............. the tool. One file. Open it in any browser. No internet, no
                           account, nothing you paste leaves your machine.
- sample/pledges.csv ..... the episode's sample pledge list (Juniper Hollow Food
                           Pantry — fictional; problems planted to test the build)
- sample/gifts.csv ....... the episode's sample processor export (gifts, refunds and
                           47 Friday batch deposit rows)
- sample/wrecked_gifts.csv the same export after a spreadsheet quietly re-saved it —
                           run it and watch the tool refuse to accuse anyone
- prompts.txt ............ the exact three prompts from the episode, word for word
                           (prompts.html is the readable version)
- checker.py ............. the independent second implementation (Python) used to
                           verify the tool — run:
                           python3 checker.py sample/pledges.csv sample/gifts.csv
- SPEC.md ................ the written contract both implementations were held to
- engine.js .............. the engine that ships inside tool.html, as its own file
- engine_v1.js / v1.html . the FIRST build, kept verbatim, bugs and all (counts the
                           batch deposits and refunds as donations; 108.5% collected;
                           top donor: the processor's own deposit row)
- engine_v2.js / v2.html . the SECOND build, kept verbatim (credits nothing without
                           paperwork, bills cancelled donors, invents 1.5%/month
                           "arrears interest", recommends thirty demand letters)
- og.png ................. the share image

HOW TO USE IT ON YOUR OWN BOOKS
1. Export your pledge list and your processor's gifts/transactions report as CSV.
2. Match the column names in SPEC.md (they are case-insensitive).
3. Open tool.html, drop the two files in, set the dials, press "Audit the pledges".
4. Read the owed-back shelf first — that's the money that costs you donors.

A flag is a reason to look — and with monthly gifts it is usually an expired card,
not a changed heart. Not legal, accounting or fundraising advice.

Every donor, business and dollar in the sample data is fictional (@example.com-grade);
the problems were planted on purpose so the build could be tested on camera.

From the episode: https://jonathangeorgegatz.github.io/pledge-keeper/
All the free tools: https://jonathangeorgegatz.github.io/tools/
The channel: https://www.youtube.com/@jonathangatz
