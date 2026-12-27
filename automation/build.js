import {readFileSync} from 'node:fs'
const {nodes,connections}=JSON.parse(readFileSync(new URL('./CargoLoom.json',import.meta.url)))
const names=new Set(nodes.map(n=>n.name))
if(names.size!==nodes.length)throw Error('Duplicate node')
const agents=nodes.filter(n=>n.type==='@n8n/n8n-nodes-langchain.agent')
const models=new Set()
const postgres=new Set()
const incoming=new Set()
for(const [name,outputs] of Object.entries(connections))for(const [channel,links] of Object.entries(outputs))for(const target of links.flat()){
 if(!names.has(name)||!names.has(target.node)||target.type!==channel)throw Error('Invalid connection '+name)
 if(channel==='ai_languageModel')models.add(target.node)
 if(channel==='ai_tool'&&nodes.find(n=>n.name===name).type==='n8n-nodes-base.postgresTool')postgres.add(target.node)
 if(channel==='main')incoming.add(target.node)
}
if(agents.length!==8||agents.some(a=>!postgres.has(a.name)||!models.has(a.name)||!incoming.has(a.name)||!connections[a.name]?.main[0]?.length))throw Error('Missing agent connection')
console.log('Verified',nodes.length,'nodes,',agents.length,'AI Agent nodes in CargoLoom.json')
