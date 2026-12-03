# ReturnSignal: status against the brief

Last checked 3 December 2026. Use this as the starting point for report section 8, and re-check it on the live site first.

**Meaning of the status column**

- **Works for a stranger**: used successfully on the live site by someone signing up.
- **Works only for us**: has run (database test, live n8n run or script) but not yet been used end to end on the live site.
- **Not built**: does not exist.

The live site cannot call n8n until `WEBHOOK_SECRET` is set in Vercel. Until then, upload, analysis, investigation and "run digest now" fail there with a clear message. After setting it, walk through each row on the live site and promote the ones that work.

## Part A

| Item | Status | Evidence | Still to do |
|---|---|---|---|
| A1 Public website | Works for a stranger | Landing and pricing open on the live address; checked at phone width | |
| A2 Accounts | Sign-up works for a stranger; separation works only for us | Sign-up confirmed on the live site; two-account isolation in `db-test.mjs` | Check two accounts on the live site |
| A3 Customer journey | Works only for us | Upload to findings run through n8n with temporary users | Run it on the live site |
| A4 AI job (structured data, routing with review, approved drafts) | Works only for us | Live runs: column matching, classification, investigation drafts | |
| A5 n8n engine | Works only for us | Six workflows, webhook and schedule triggers, secret on every webhook | |
| A6 Database | Works only for us | Supabase; customers, data and every successful model call stored | |
| A7 Plans with enforced limits | Works only for us | Limit enforced in the database test | Hit the Starter limit on the live site |
| A8 Owner admin page | Works only for us | Built; no account has been made owner yet | Choose the owner account |
| A9 Fails politely | Works only for us | Failure drill and retry run through n8n; the missing-secret error showed a clear message on the live site | Run the drill on the live site |
| A10 Evidence | Works only for us | 30 cases in `eval/testset.csv`, results in `eval/` | See the notes below |
| A11 Numbers | Works only for us | Owner page computes cost, margin and break-even from recorded calls | Enter fixed costs, and manual minutes and hourly cost from interviews |

## Part B

| Item | Status | Notes |
|---|---|---|
| B6 Scheduled work (weekly digest) | Works only for us | "Run now" path has run; confirm one scheduled Monday run |
| B7 Approval queue | Works only for us | Approve, edit or reject; the product sends nothing |
| B8 Files (CSV and Excel) | Works only for us | Excel tested with real date cells |
| B9 Usage dashboard | Works only for us | Charts from the customer's own records |
| B10 Onboarding under three minutes | Works only for us, timing not proven | 40 Excel rows: 13–26 s to read, 91 s to analyse, one run. Time it on the live site with the sample |
| B14 Guardrails | Works only for us | Instructions hidden in notes are flagged; test cases t26 and t27 |
| B1 Real users | Not done | Needs five people outside the group |
| B2 Teams and roles | Not built | |
| B3 Knowledge base | Not built | |
| B4 Agent with outside tools | Not built | |
| B5 Channel beyond the website | Not built | |
| B11 Two languages | Not built | Roman Urdu notes are classified, but the interface and AI writing are English |
| B12 Customer API | Not built | |
| B13 Model comparison | Not built | |

## Notes on the test results

- Prompt v1 copies the example confidence of 0.0 from its own instructions, so every record goes to review. On `nvidia/nemotron-3.5-lightning:free`: v1 passed 0 of 30 (category correct 23), v2 passed 30 of 30. See `eval/results.xlsx`.
- The live setting, `openrouter/free`: v2 passed 30 of 30, answered by `nvidia/nemotron-3-ultra-550b-a55b:free`. Two requests timed out before it finished. See `eval/results-v2-openrouter-free.xlsx`. v1's only run on this setting was 16 of 30.
- The same author wrote the test set and prompt v2, so 30 of 30 is likely optimistic. Have a teammate add unseen cases.
- Prompt v2 is the live prompt.

## What we would not trust yet

- Speed and quality on `openrouter/free`: it routes to a different free model from run to run, requests can time out, and there is a daily request cap.
- Scores and findings reflect what the uploaded data reports, not proven fault.
- The sudden-change and data-mismatch rules have been checked on sample data only.
