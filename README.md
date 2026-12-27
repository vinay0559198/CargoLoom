# CargoLoom

**Freight forwarding from the first enquiry to the last shipment update.** CargoLoom gives clients a place to request a quotation, track a shipment or raise a support ticket. Staff use one workspace to review documents, price freight, prepare bookings and answer clients.

[Install locally](#install-locally) · [Try a quotation](#try-a-quotation) · [Connected tools](#connected-tools) · [n8n workflow](automation/CargoLoom.json) · [Integration setup](docs/integrations.md)

## How it works

A client enters the shipment details once. CargoLoom links the enquiry, ticket and versioned quotation in PostgreSQL. One n8n workflow coordinates the steps and uses a local language model to interpret requests. The application calculates prices from explicit rates and validates the records before saving a change.

```mermaid
flowchart LR
    C["Client portal"] --> API["CargoLoom API"]
    S["Staff workspace"] --> API
    API <-->|Records and PDFs| DB[("PostgreSQL")]
    API <-->|Authenticated jobs| N["One n8n workflow"]
    N <-->|Eight AI agents| L["Ollama · Qwen"]
    N -->|Scoped reads| DB
    N -.-> G["Gmail"]
    API -.-> M["MiLog"]
    C -.-> B["Bolna voice"]
```

| Stage | What happens |
| --- | --- |
| Enquiry | A guest supplies the route, mode, cargo, weight and contact details. CargoLoom returns a reference and creates a ticket. Gmail can send a thank-you when enabled. |
| Quotation | A request with a valid weight in kilograms generates an internal sample PDF. Staff can replace the example rates with verified charges, review the terms and approve a new version. |
| Booking | The shipment agent suggests booking details. Staff check and confirm them, then share the shipment number. This records a booking locally. Carrier reservations happen separately. |
| Tracking | The client enters the exact shipment number and asks for the destination, departure, last reported location, ETA, total time or issued price. The assistant answers the question asked. An unknown number reveals no shipment details. |
| Support | Guests can request help without signing in. They can check a ticket with the reference and original email. Staff can use **Refresh** to see new tickets and updates. |

The [workflow](automation/CargoLoom.json) contains eight AI agents for daily briefings, document and customs review, shipment preparation, quotation review, exceptions, client communication, website assistance and tracking. Each agent uses an Ollama chat model and a read-only PostgreSQL tool. Staff review suggested changes and outgoing quotations.

## Connected tools

| Tool | Purpose | Setup |
| --- | --- | --- |
| React, Vite and Tailwind CSS | Client portal and staff dashboard | Built in Docker |
| Node.js and Express | Email sign-in, validation, pricing, tracking and internal callbacks | Built in Docker |
| PostgreSQL 16 | Enquiries, shipment events, tickets, quote versions, PDFs and separate sample data | Started by Compose |
| n8n | Webhooks, schedules and a single freight workflow | Imported and published by the installer |
| Ollama and Qwen 3.5 4B | Local language processing and agent decisions | Run Ollama on the host |
| Python, ReportLab and Poppler | Generate PDF quotations and read text from uploaded PDFs | Included in the web image |
| Gmail OAuth or SMTP | Client acknowledgements and controlled email delivery | Optional, off by default |
| Browser speech and Bolna | Voice questions, spoken answers and optional hosted calls | Browser support or a Bolna account |
| MiLog | Submit quotation data and check the register and file separately | Optional, live registration unresolved |

> **MiLog status.** A live test returned a pending receipt, then HTTP 404 on lookup. The register showed zero quotations and the response listed zero attachments. Delayed registration and PDF recovery passed a simulation. Live PDF storage remains unverified. See [how the workflow checks MiLog](docs/integrations.md#milog).

## Install locally

Use a computer with Git, Node.js 22.12 or newer, npm, Docker Desktop with Compose v2, and Ollama. Start Docker Desktop and Ollama first. The default ports are **4340** for CargoLoom, **5678** for n8n and **11434** for Ollama. Allow time for the first model and image downloads.

### 1. Get the source and model

```bash
git clone https://github.com/vinay0559198/CargoLoom.git
cd CargoLoom
ollama pull qwen3.5:4b
ollama list
```

If Ollama is installed as a CLI only, start `ollama serve` in a separate terminal. Docker needs to reach it at `host.docker.internal:11434`.

### 2. Start the local services

```bash
npm run local
```

The installer creates random local credentials under `.local/`, builds the web app, starts PostgreSQL and n8n, then imports and publishes the workflow. Docker installs the application dependencies. You can leave Gmail, MiLog and Bolna disconnected during the first run.

If either port is occupied, run `npm run setup` **before** `npm run local`. Change `WEB_PORT` and `N8N_PORT` in `.local/.env`, then use those ports for the links below. This distribution starts its own n8n instance. Keep its containers and volumes separate from any existing installation.

### 3. Create your first account

1. Copy the one-time setup code from your private terminal. It lasts 15 minutes. If it expires or you ran the installer without an interactive terminal, run `npm run account`.
2. Open [Staff sign-in](http://localhost:4340/#home). Enter the setup code, your name, email and a password of at least 12 characters. Future sign-ins use email and password.
3. Open [n8n](http://localhost:5678/) and complete its own first-run account setup if prompted. Find **CargoLoom • Freight operations agent** in **Workflows**. The editor login is separate from the CargoLoom login.
4. Check [service health](http://localhost:4340/health) for `{"ok":true}`. Run `npm run status` to check all three containers.

## Try a quotation

1. Open the [client portal](http://localhost:4340/) and request a quote. Use `customer@example.invalid`, Chennai to Dubai, air freight, textiles and **150 kg**. Add dimensions, a future pickup date and document details. Keep the reference.
2. Open [Client tickets](http://localhost:4340/#tickets) in the **Live** workspace. Click **Refresh** after processing, select the reference and choose **View quotation**.
3. Open the generated PDF. The sample total should be **USD 835.00** from a USD 115 base plus 150 × USD 4.80. The reserved address skips Gmail and MiLog delivery. The local test record remains in the database.

These rates are illustrative. Check carrier charges, currency, duties, taxes and validity before issuing a real offer.

## Tracking and voice

Open [shipment tracking](http://localhost:4340/#tracking). Use a confirmed booking number. An enquiry reference cannot stand in for a shipment number. Ask “Where is it now?” or “When will it arrive?” to retrieve the corresponding stored fact. The map illustrates the route using recorded updates. It does not provide live GPS.

**Track by voice** accepts spoken digits. Type numbers containing letters. **End call** releases the microphone. Browser speech recognition may use a remote service. The optional **Call CargoLoom** action sends audio and verified shipment facts to Bolna. Protect shipment numbers because anyone with a valid number can request the associated details and issued price.

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run status` | Show container health |
| `npm run stop` | Stop this stack and retain its volumes |
| `npm run up` | Rebuild and start the services after configuration changes |
| `npm run connect` | Install the workflow if missing and preserve existing n8n edits |
| `npm run account` | Issue a private setup or password reset code |
| `npm run workflow` | Check the workflow graph and eight model and database connections |
| `npm ci && npm test` | Install local dependencies and run unit tests |
| `npm run test:status` | Run isolated database and email simulations after building the Docker images |

## Project structure

- [src/](src/) contains the React portal, tracking, voice controls and staff workspace.
- [server/](server/) contains the Express API, PostgreSQL schema, PDF renderer and integration logic.
- [automation/](automation/) contains the n8n export and workflow validation script.
- [scripts/](scripts/) contains setup, credential pairing and Docker commands.
- [tests/](tests/) contains unit tests and isolated integration fixtures.
- [docs/integrations.md](docs/integrations.md) covers optional connections, troubleshooting and privacy.

Keep `.local/`, keys, login codes, database backups and customer documents out of Git. The default stack binds to localhost. Review access controls, rate limits, backups and HTTPS before making it accessible to clients over the internet.
