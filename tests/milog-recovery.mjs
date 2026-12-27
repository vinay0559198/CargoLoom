// Run in a fresh Node process inside the application container. Only TEMP tables
// are visible, and all HTTP is simulated locally. No calls reach the provider.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {live} from '../server/db.js'
import {documentHash} from '../server/documents.js'
import {publish,attachQuote,reconcile,earlyCheck} from '../server/milog-publication.js'

const ticket=randomUUID(),ref='ENQ-DA7A0001',email='client@freight.test'
const pdf=Buffer.from('%PDF-1.4\nSynthetic test data only\n%%EOF'),digest=documentHash(pdf)
const file='Sample-'+ref+'.pdf'
const data={category:'Quote',company:'CargoLoom LIVE TEST',contact:'Test Client',email,consent:'yes',
 from:'IN',to:'AE',origin:'Chennai',destination:'Dubai',cargo:'Fixture',weight:'150 kg',mode:'Air'}
let listed=false,posted=0,uploaded=0,lookups=0
const remote={id:'canonical',sender_reference:ref,email,attachments:[]}
const http=globalThis.fetch
globalThis.fetch=async(url,options)=>{
 const path=new URL(url).pathname
 if(options.method==='POST'&&path==='/api/quotes'){
  posted++
  const q=JSON.parse(options.body)
  assert.equal(q.sender_reference,ref)
  assert.deepEqual(Buffer.from(q.attachments[0].content_base64,'base64'),pdf)
  return Response.json({id:'receipt',status:'pending',attachments:[],sender_reference:ref})
 }
 if(path==='/api/quotes')return Response.json(listed?[remote]:[])
 if(path==='/api/quotes/receipt'){lookups++;return Response.json({detail:'Quote not found'},{status:404})}
 if(path==='/api/quotes/canonical')return Response.json(remote)
 if(path==='/api/quotes/canonical/attachments'&&options.method==='POST'){
  uploaded++
  const f=options.body.get('file')
  assert.equal(f.name,file)
  assert.equal(f.type,'application/pdf')
  assert.equal(documentHash(Buffer.from(await f.arrayBuffer())),digest)
  remote.attachments.push({filename:file,sha256:digest,size:pdf.length})
  return Response.json({ok:true})
 }
 throw Error('Unexpected simulated operation')
}
try{
 assert.equal(live.totalCount,0)
 live.options.max=1
 live.options.options='-c search_path=pg_temp'
 assert.equal((await live.query('SHOW search_path')).rows[0].search_path,'pg_temp')
 await live.query(`
  CREATE TEMP TABLE client_tickets(id uuid,ref text,data jsonb,crm text,created timestamptz DEFAULT now());
  CREATE TEMP TABLE enquiries(id int,reference text,source text,customer_id int,revision int,thread_id text);
  CREATE TEMP TABLE quotations(id int,enquiry_id int,recipient text,status text,version int,revision int,rates jsonb,selling numeric,currency text,body text,publication jsonb);
  CREATE TEMP TABLE quotation_documents(quote_id int,content bytea,filename text,digest text,recipient text,body text);
  CREATE TEMP TABLE customers(id int,email text);
  CREATE TEMP TABLE milog_requests(external_id text PRIMARY KEY,reference text,customer text,email text,origin text,destination text,status text,mode text,eta text,synced_at timestamptz DEFAULT now());
  CREATE TEMP TABLE sync_status(name text PRIMARY KEY,checked_at timestamptz,success boolean,message text);`)
 await live.query("INSERT INTO client_tickets(id,ref,data,crm) VALUES ($1,$2,$3,'Queued')",[ticket,ref,data])
 await live.query("INSERT INTO customers VALUES (1,$1)",[email])
 await live.query("INSERT INTO enquiries VALUES (2,$1,'Website',1,1,$2)",[ref,ticket])
 await live.query("INSERT INTO quotations VALUES (3,2,$1,'SAMPLE',1,1,$2,835,'USD','Fixture',NULL)",[email,{sample:true}])
 await live.query("INSERT INTO quotation_documents VALUES (3,$1,$2,$3,$4,'Fixture')",[pdf,file,digest,email])
 const input={id:ticket,execution:'offline'}
 assert.equal((await publish('milog-submit',input)).state,'Submitted')
 assert.equal((await publish('milog-verify',input)).detailHttp,404)
 assert.equal((await attachQuote(input)).skipped,true)
 assert.equal((await publish('milog-submit',input)).skipped,true)
 assert.equal((await reconcile()).pending,1)
 assert.deepEqual([posted,uploaded,lookups],[1,0,1])
 console.log('PASS · simulated receipt, 404, no premature upload, no repeated POST or failed lookup')
 assert.equal((await earlyCheck('104')).checked,0)
 await live.query("UPDATE client_tickets SET created=now()-interval '4 minutes'")
 assert.equal((await earlyCheck('105')).pending,1)
 assert.equal((await earlyCheck('106')).checked,0)
 assert.deepEqual([posted,uploaded,lookups],[1,0,1])
 console.log('PASS · recent receipt checked once, no resend, no duplicate lookup')
 listed=true
 assert.deepEqual(await reconcile(),{verified:1,checked:1,registered:1,pending:0})
 assert.equal((await reconcile()).checked,0)
 assert.equal((await attachQuote(input)).skipped,true)
 const {publication:p}=(await live.query('SELECT publication FROM quotations')).rows[0]
 assert.equal(p.receipt_id,'receipt')
 assert.equal(p.external_id,'canonical')
 assert.equal(p.proof,'Digest verified')
 assert.deepEqual([posted,uploaded,lookups],[1,1,1])
 console.log('PASS · simulated new register ID, single PDF upload, SHA-256 verification and clean replay')
}finally{globalThis.fetch=http;await live.end()}
