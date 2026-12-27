CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, name text NOT NULL, login text UNIQUE NOT NULL,
  role text NOT NULL CHECK (role IN ('Manager','Operator')), password_hash text NOT NULL
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS setup_pending boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY, user_id int REFERENCES users, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS customers (
  id serial PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL
);
CREATE TABLE IF NOT EXISTS shipments (
  id serial PRIMARY KEY, reference text UNIQUE NOT NULL, customer_id int NOT NULL REFERENCES customers,
  origin text NOT NULL, destination text NOT NULL, mode text NOT NULL, status text NOT NULL,
  eta date, tracking_code text, source text NOT NULL, updated_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS emails (
  id serial PRIMARY KEY, message_id text UNIQUE NOT NULL, sender text NOT NULL, sender_name text NOT NULL,
  subject text NOT NULL, body text NOT NULL, attachments jsonb DEFAULT '[]', received_at timestamptz NOT NULL DEFAULT now(),
  shipment_id int REFERENCES shipments, direction text NOT NULL DEFAULT 'IN',
  recipient text, status text NOT NULL DEFAULT 'NEW', source text NOT NULL, read_at timestamptz
);
CREATE TABLE IF NOT EXISTS email_classifications (
  email_id int PRIMARY KEY REFERENCES emails, category text NOT NULL, customer text,
  reference text, urgency text NOT NULL, requested_action text NOT NULL, summary text NOT NULL, engine text NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_drafts (
  id serial PRIMARY KEY, email_id int UNIQUE NOT NULL REFERENCES emails, body text NOT NULL,
  version int NOT NULL DEFAULT 1, status text NOT NULL DEFAULT 'PENDING',
  engine text NOT NULL, updated_at timestamptz DEFAULT now(), outgoing_id int REFERENCES emails
);
CREATE TABLE IF NOT EXISTS draft_versions (
  draft_id int REFERENCES ai_drafts, version int, body text NOT NULL, editor int REFERENCES users,
  created_at timestamptz DEFAULT now(), PRIMARY KEY(draft_id,version)
);
CREATE TABLE IF NOT EXISTS approvals (
  id serial PRIMARY KEY, draft_id int, version int, user_id int NOT NULL REFERENCES users, decision text NOT NULL,
  reason text, created_at timestamptz DEFAULT now(),
  FOREIGN KEY(draft_id,version) REFERENCES draft_versions, UNIQUE (draft_id,version)
);
CREATE TABLE IF NOT EXISTS tasks (
  id serial PRIMARY KEY, title text NOT NULL, assignee int REFERENCES users, shipment_id int REFERENCES shipments,
  email_id int REFERENCES emails, due_at timestamptz NOT NULL, priority text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN', created_at timestamptz DEFAULT now(), completed_at timestamptz,
  kind text DEFAULT 'MANUAL'
);
CREATE TABLE IF NOT EXISTS follow_ups (
  id serial PRIMARY KEY, task_id int UNIQUE NOT NULL REFERENCES tasks, created_at timestamptz DEFAULT now(), status text DEFAULT 'UNREAD'
);
CREATE TABLE IF NOT EXISTS activity_logs (
  id serial PRIMARY KEY, user_id int REFERENCES users, event text NOT NULL, detail text NOT NULL,
  email_id int REFERENCES emails, shipment_id int REFERENCES shipments, created_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS jobs (
  id uuid PRIMARY KEY, kind text NOT NULL, actor int REFERENCES users, input jsonb NOT NULL, analysis jsonb, result jsonb,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS open_task_deadlines ON tasks(due_at) WHERE status='OPEN';
CREATE INDEX IF NOT EXISTS recent_mail ON emails(received_at DESC);
CREATE INDEX IF NOT EXISTS shipment_emails ON emails(shipment_id);
CREATE OR REPLACE VIEW flow_queue AS SELECT id,kind,input->>'message_id' AS message_id FROM jobs
  WHERE result IS NULL AND created_at > now() - interval '10 minutes';
CREATE OR REPLACE VIEW flow_messages AS SELECT id,message_id FROM emails WHERE direction='IN';
CREATE OR REPLACE VIEW flow_matches AS SELECT j.id,s.id AS shipment_id
  FROM jobs j JOIN shipments s ON s.reference = j.analysis->>'reference'
  JOIN customers c ON c.id=s.customer_id AND c.email=j.input->>'sender'
  WHERE j.result IS NULL AND j.created_at > now() - interval '10 minutes';
CREATE OR REPLACE VIEW flow_due AS SELECT t.id FROM tasks t LEFT JOIN follow_ups f ON f.task_id=t.id
  WHERE t.status='OPEN' AND t.due_at <= now() AND f.id IS NULL;
CREATE TABLE IF NOT EXISTS milog_requests(
  external_id text PRIMARY KEY, reference text, customer text, email text, origin text,
  destination text, status text, mode text, eta text, synced_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sync_status(
  name text PRIMARY KEY, checked_at timestamptz, success boolean, message text
);

-- The local shipment owns at most one remote quote, even with concurrent webhook deliveries.
CREATE TABLE IF NOT EXISTS milog_links (
 shipment_id int PRIMARY KEY REFERENCES shipments(id),
 email_id int NOT NULL REFERENCES emails(id),
 external_id text UNIQUE,
 state text NOT NULL CHECK(state IN ('CREATING','LINKED','CHECK_REQUIRED','REJECTED')),
 detail text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
-- A verified CRM contact is separate from the quote ID returned by the API.
ALTER TABLE milog_links ADD COLUMN IF NOT EXISTS client_url text
  CHECK (client_url LIKE 'https://portal.milog.org/client?seed=crm_contact&%');
ALTER TABLE emails ADD COLUMN IF NOT EXISTS gmail_id text;
CREATE UNIQUE INDEX IF NOT EXISTS unique_sent_gmail ON emails(gmail_id) WHERE gmail_id IS NOT NULL;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS last_location text;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS location_at timestamptz;

-- Enquiries share the existing inbox and employee task list.
CREATE TABLE IF NOT EXISTS enquiries (
  id serial PRIMARY KEY, reference text UNIQUE NOT NULL, customer_id int NOT NULL REFERENCES customers,
  contact text NOT NULL, company text, phone text, source text NOT NULL, thread_id text NOT NULL,
  owner_id int NOT NULL REFERENCES users, details jsonb NOT NULL, summary text, missing jsonb NOT NULL,
  priority text NOT NULL, state text NOT NULL DEFAULT 'OPEN', created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(), revision int NOT NULL DEFAULT 1,
  UNIQUE (source,thread_id,customer_id)
);
ALTER TABLE emails ADD COLUMN IF NOT EXISTS enquiry_id int REFERENCES enquiries;
-- A pre-booking enquiry has no shipment. Keep its own receipt across revisions.
ALTER TABLE enquiries ADD COLUMN IF NOT EXISTS milog_submission jsonb;
ALTER TABLE emails ADD COLUMN IF NOT EXISTS thread_id text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS enquiry_id int REFERENCES enquiries;
CREATE INDEX IF NOT EXISTS thread_mail ON emails(enquiry_id,id);
CREATE TABLE IF NOT EXISTS quotations (
  id serial PRIMARY KEY, enquiry_id int REFERENCES enquiries NOT NULL, revision int NOT NULL,
  version int NOT NULL, author int NOT NULL REFERENCES users, recipient text NOT NULL,
  rates jsonb NOT NULL, cost numeric(16,2) NOT NULL, selling numeric(16,2) NOT NULL,
  currency text NOT NULL, valid_until date NOT NULL, body text NOT NULL, engine text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING', created_at timestamptz DEFAULT now(), sent_at timestamptz,
  outgoing_id int UNIQUE REFERENCES emails, UNIQUE(enquiry_id,version)
);
CREATE TABLE IF NOT EXISTS quote_approvals (
  quote_id int PRIMARY KEY REFERENCES quotations, employee int NOT NULL REFERENCES users,
  version int NOT NULL, recipient text NOT NULL, approved_body text NOT NULL, approved_at timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS desk_errors (
  id serial PRIMARY KEY, enquiry_id int REFERENCES enquiries, reason text NOT NULL,
  created_at timestamptz DEFAULT now(), resolved_at timestamptz, resolved_by int REFERENCES users
);
CREATE UNIQUE INDEX IF NOT EXISTS one_case_reminder ON tasks(enquiry_id,kind) WHERE enquiry_id IS NOT NULL;

-- Persist each exact customer document separately from dashboard and workflow metadata.
CREATE TABLE IF NOT EXISTS quotation_documents (
  quote_id int PRIMARY KEY REFERENCES quotations ON DELETE CASCADE,
  filename text NOT NULL, content bytea NOT NULL, digest text NOT NULL,
  body text NOT NULL, recipient text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE quote_approvals ADD COLUMN IF NOT EXISTS pdf_digest text;

CREATE TABLE IF NOT EXISTS client_tickets (
 id uuid PRIMARY KEY, ref text UNIQUE NOT NULL, created timestamptz DEFAULT now(),
 data jsonb NOT NULL, state text DEFAULT 'Open', mail text DEFAULT 'Queued',
 crm text DEFAULT 'Queued', analysis jsonb, started timestamptz, staff text
);

CREATE TABLE IF NOT EXISTS agent_runs (
 id bigserial PRIMARY KEY, kind text NOT NULL, source text NOT NULL, record_id text, ref text,
 actor int REFERENCES users, model text NOT NULL, output jsonb NOT NULL, created timestamptz DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shipment_events (
 id bigserial PRIMARY KEY, shipment_id int NOT NULL REFERENCES shipments ON DELETE CASCADE,
 status text NOT NULL, location text, eta date, recorded timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shipment_event_lookup ON shipment_events(shipment_id,recorded DESC);
CREATE OR REPLACE FUNCTION record_shipment_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR (NEW.status,NEW.last_location,NEW.eta) IS DISTINCT FROM (OLD.status,OLD.last_location,OLD.eta) THEN
 INSERT INTO shipment_events(shipment_id,status,location,eta) VALUES (NEW.id,NEW.status,NEW.last_location,NEW.eta);
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER capture_shipment_event AFTER INSERT OR UPDATE ON shipments FOR EACH ROW EXECUTE FUNCTION record_shipment_event();

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS departed_on date;
ALTER TABLE shipments ADD COLUMN IF NOT EXISTS delivered_on date;
CREATE INDEX IF NOT EXISTS shipments_lookup_code ON shipments(upper(coalesce(nullif(tracking_code,''),reference)));

-- Minimal, expiring AI context. Raw document text never enters this table.
CREATE UNLOGGED TABLE IF NOT EXISTS agent_snapshots (
 id uuid PRIMARY KEY, kind text NOT NULL, evidence jsonb NOT NULL,
 expires timestamptz NOT NULL DEFAULT now()+interval '160 seconds'
);

ALTER TABLE shipments ADD COLUMN IF NOT EXISTS booking_enquiry int REFERENCES enquiries;
CREATE UNIQUE INDEX IF NOT EXISTS one_booking_per_enquiry ON shipments(booking_enquiry) WHERE booking_enquiry IS NOT NULL;

ALTER TABLE quotations ADD COLUMN IF NOT EXISTS test_copy_receipt text;

-- A checked CRM contact and a registered quotation are independent records.
ALTER TABLE client_tickets ADD COLUMN IF NOT EXISTS verified_contact_url text
 CHECK(verified_contact_url LIKE 'https://portal.milog.org/client?seed=crm_contact&%');
ALTER TABLE quotations ADD COLUMN IF NOT EXISTS publication jsonb;
-- Time-limited authorizations for a single end-to-end sample email. No public insert path.
CREATE TABLE IF NOT EXISTS test_deliveries(
 ticket uuid PRIMARY KEY, recipient text NOT NULL, expires timestamptz NOT NULL,
 claimed_at timestamptz, quote_id integer UNIQUE REFERENCES quotations, gmail_receipt text
);
