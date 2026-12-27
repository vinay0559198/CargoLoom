# Connecting CargoLoom

[README](../README.md) · [Example settings](../.env.example) · [Workflow](../automation/CargoLoom.json)

Start with the local installation in the README. Edit **`.local/.env`** for this installation only. The example file contains defaults for the first run. After changing the local settings, run `npm run up` and check `npm run status`. Only connect services that should receive customer information.

## n8n and Ollama

`npm run local` starts a dedicated n8n instance. The installer imports three local credentials for authenticated internal requests, read-only PostgreSQL views and Ollama. n8n stores its configuration and credentials in a named Docker volume. CargoLoom stores its application data in a separate PostgreSQL volume. Back up both volumes and the private settings together.

Open [n8n](http://localhost:5678/), then **Workflows → CargoLoom • Freight operations agent**. Search the canvas for **Choose freight agent** or **Tracking chat**. Tracking, quotation preparation, support, scheduled checks and optional email use the same workflow. The daily briefing runs at 08:00 Asia/Kolkata.

The default model is `qwen3.5:4b`. Keep Ollama running on the host. For a different local model tag, pull that model, set `OLLAMA_MODEL` and apply the settings before the first import. The model must support tools and structured output. Other models have not been tested.

Running `npm run connect` again preserves an installed workflow. **Export your n8n edits first** if you need to replace it. Running `node scripts/connect.js --replace` replaces the installed workflow with the repository copy and publishes it. This resets optional Gmail bindings and disabled nodes. Reapply any customizations in n8n afterward.

## Gmail

The repository contains no Gmail OAuth token or account connection. Gmail nodes are disabled in the export. The sample quotation walkthrough works without them.

1. In the local n8n editor, create a Gmail OAuth2 credential for the business mailbox using your own Google OAuth client. Use the redirect URI displayed by n8n. Sign in to the intended mailbox.
2. For website acknowledgements, assign that credential to **Send thank you** and enable the node. For inbound email, also assign it to the **Gmail · FLOW-QUOTE + ML-10001** trigger, **Read original headers**, **Gmail · Send in thread** and **Gmail · Reply with PDF**. Enable only the routes you intend to run. Leave **Gmail · Deliver test PDF to client** disabled during normal operation. It requires a separate, one-time test authorization.
3. Review the trigger’s inbox filter and publish the workflow. It initially selects recent subjects containing `FLOW-QUOTE` or the test reference `ML-10001`. Change the reference in both the trigger and the settings if you use a different test shipment.
4. Set `GMAIL_FROM` to the connected mailbox, leave `ENABLE_DELIVERY=false` and set `ENABLE_GMAIL_SEND=true` only when ready for real mail. Website acknowledgements can then go to consenting visitors. Protect the public form before exposing it outside localhost.
5. For incoming quotation email, enable `FLOW_QUOTE_SCOPE=any` and set `FLOW_QUOTE_AFTER` to the UTC start time in ISO 8601 format. This opts in to processing qualifying new senders. For shipment status tests, use a separate inbox in `GMAIL_TEST_RECIPIENT`, set `GMAIL_TEST_REFERENCE` and supply `GMAIL_AUTO_STATUS_AFTER` only if you intend automatic replies.
6. Restart with `npm run up`. Test with an address you control and check both the receiving inbox and the ticket. A thank-you acknowledges the enquiry. A sent, reviewed Gmail quote has its own delivery record.

SMTP is an alternative for the approved outbound mail path. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` and `SMTP_FROM`, turn off Gmail sending, then enable `ENABLE_DELIVERY`. SMTP does not replace Gmail OAuth for the Gmail trigger or the website thank-you node.

## MiLog

MiLog is optional. Website quote submissions can send contact information, route, cargo, sample price details and the PDF to the configured project. Test with synthetic information and your own approved mailbox first.

1. Configure your own `MILOG_PROJECT` using the 32-character project identifier, and set `MILOG_REGION` for the workspace. If using the project’s public form, use its widget identifier for `MILOG_WIDGET_KEY`.
2. Run `npm run pair` and open the temporary local form at `http://127.0.0.1:4339` to verify a Requests & shipments read key.
3. If you intend to write requests, run `npm run pair-writer` and open `http://127.0.0.1:4341` for a separate write key. The forms store keys in the private pairing folder. Never paste them into the workflow JSON.
4. Run `npm run up`. Inspect **Client tickets** and compare the ticket with the [MiLog request register](https://portal.milog.org/crm/requests).

The final n8n node reports three separate results. **Receipt** means MiLog accepted the request. **Registered** requires a matching client and quotation in the project register. **Attached** requires file evidence on the matched quote. The proof distinguishes a filename and size match from a verified digest.

If a receipt returns HTTP 404, a timer checks for a matching register entry after a short delay. A second schedule reviews up to five pending items every 30 minutes for seven days. The workflow avoids repeating uncertain submissions and checks the recipient and target before attempting an upload.

**Current limitation.** The live test returned a pending receipt and zero attachments. The detail lookup returned HTTP 404 and the register remained empty. The delayed recovery path passed with simulated responses and temporary database tables. The live project routing and upload format still require verification before relying on automatic MiLog storage.

## Browser speech and Bolna

Tracking by text works without a microphone. On a supported browser, grant microphone access on localhost to try hands-free tracking. A browser speech service may process audio remotely.

For optional Bolna calls, configure your own web-call agent with the [voice prompt](bolna-prompt.txt) and its `shipment_status` variable. Set `BOLNA_AGENT_ID` and `BOLNA_PUBLIC_KEY`, then run `npm run up`. The browser receives these two values on a valid tracking lookup. **Use a publishable web-call key only.** Keep private API keys out of browser settings.

The included call UI assumes a two-minute limit and a 15-second silence cutoff. Configure those limits in Bolna or adjust the UI to match your agent. Check recording, consent and usage charges before enabling calls. Bolna receives microphone audio and the shipment summary, including any issued quotation.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Port already in use | Set unused `WEB_PORT` and `N8N_PORT` values in the local environment and use those ports in the URLs. |
| Missing setup code | Run `npm run account` in an interactive terminal. Codes expire in 15 minutes. For an existing account choose **Forgot password?**. |
| Webhook unavailable | Confirm the workflow is published. Allow n8n time to apply a new import. Check `node scripts/compose.js logs --tail 60 n8n`. |
| No local model | Check `ollama list` and confirm Docker can reach the configured host. The packaged workflow targets Docker Desktop. |
| No tracking result | Use the exact number from a confirmed booking in the live workspace. Sample records are separate. |
| No automatic email | Check the workflow node, credential, sending flags, sender filters and time window. Reserved test addresses intentionally skip external delivery. |

The optional `npm run test:integration` command requires a separate disposable test installation. Supply `FLOW_TEST_OWNER`, `FLOW_TEST_OWNER_PASSWORD`, `FLOW_TEST_EMPLOYEE` and `FLOW_TEST_EMPLOYEE_PASSWORD` as temporary environment variables. Set `CARGOLOOM_TEST_URL` for a nondefault test port. Avoid running fixtures against a production database.
