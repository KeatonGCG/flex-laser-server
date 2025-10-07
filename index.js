import express from 'express'
import cors from 'cors'
import dotenv from 'dotenv'
import bodyParser from 'body-parser'
import fetch from 'node-fetch'

dotenv.config()
const app = express()
app.use(cors())
app.use(bodyParser.json())

const PORT = process.env.PORT || 4014
const OPENAI_API_KEY = process.env.OPENAI_API_KEY
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4o-mini'
const TARGETS_CSV_URL = process.env.TARGETS_CSV_URL || ''

function seededRand(seed){ let s=0; for(let i=0;i<seed.length;i++) s=(s*31+seed.charCodeAt(i))%2147483647; return ()=> (s=(s*48271)%2147483647)/2147483647 }
function makeMix(club, week){
  const base = club==='Sandcastle' ? {Regular_OE:.26,AllInc_1Y:.22,Regular_1Y:.15,AllInc_OE:.16,Regular_2Y:.09,Other:.12}
                                   : {Regular_OE:.30,AllInc_1Y:.18,Regular_1Y:.14,AllInc_OE:.13,Regular_2Y:.09,Other:.16}
  const rnd = seededRand(`${club}-${week}`)
  const j=(v,p)=>Math.max(0,v*(1+(rnd()-.5)*2*p))
  const m={Regular_OE:j(base.Regular_OE,.12),AllInc_1Y:j(base.AllInc_1Y,.12),Regular_1Y:j(base.Regular_1Y,.12),AllInc_OE:j(base.AllInc_OE,.12),Regular_2Y:j(base.Regular_2Y,.12),Other:j(base.Other,.12)}
  const sum=Object.values(m).reduce((a,b)=>a+b,0)||1; for(const k of Object.keys(m)) m[k]=+(m[k]/sum).toFixed(4); return m
}

function genWeeks(seedBase, club){
  const weeks=[]; const start=34,end=42; let leadsBase=seedBase, callsBase=seedBase*2.8
  for(let w=start; w<end; w++){
    const r=(n,p=.12)=>Math.round(n*(1+(Math.random()-.5)*p))
    const Week=`2025-W${w}`
    const Leads=r(leadsBase), Calls=r(callsBase)
    const Booked=Math.round(Leads*.28), Shows=Math.round(Booked*.65)
    const ApptSales=Math.round(Shows*.55), WalkInSales=r(Math.round(Leads*.08),.5)
    const Cancelled=r(Math.round((ApptSales+WalkInSales)*.35),.4)
    const RFC=r(Math.round((ApptSales+WalkInSales)*.25),.35)
    const EFT=Math.round((ApptSales+WalkInSales-Cancelled)*38)
    const NetSales=ApptSales+WalkInSales-Cancelled+Math.round(Math.random()*4)
    const AnswerRate=+(Math.max(.12,Math.min(.28,.18+(Math.random()-.5)*.06))).toFixed(3)
    const CloseRate=+(Math.max(.4,Math.min(.75,.55+(Math.random()-.5)*.12))).toFixed(3)
    const mix=makeMix(club, Week)
    const Digital={ IG_Reach:r(900+(w-start)*30,.15), IG_Followers:5200+(w-start)*25+Math.round(Math.random()*30),
                    Web_Visitors:r(1800+(w-start)*20,.12), Web_Sources:{Meta:.42,Google:.33,Direct:.17,Referral:.08} }
    const Meta_Leads=Math.round(Leads*Digital.Web_Sources.Meta)
    const Google_Leads=Math.round(Leads*Digital.Web_Sources.Google)
    const Direct_Leads=Math.round(Leads*Digital.Web_Sources.Direct)
    const Referral_Leads=Leads-Meta_Leads-Google_Leads-Direct_Leads
    weeks.push({Club:club,Week,Leads,Calls,Booked,Shows,ApptSales,WalkInSales,Cancelled,RFC,EFT,NetSales,AnswerRate,CloseRate,CAC:45+Math.round(Math.random()*8),
                LTV_to_CAC:+(2.5+Math.random()*0.8).toFixed(2),Payback_months:+(5+Math.random()*2).toFixed(1),Contribution:3500+Math.round(Math.random()*800),
                Mix:mix,Digital,Meta_Leads,Google_Leads,Direct_Leads,Referral_Leads})
    leadsBase+=Math.round((Math.random()-.5)*40)
  } return weeks
}
const DATA={Flex:genWeeks(680,'Flex'), Sandcastle:genWeeks(520,'Sandcastle')}

let TARGETS={}
for(const club of Object.keys(DATA)){
  TARGETS[club]=DATA[club].map(w=>({Club:club,Week:w.Week,Target_NetSales:Math.round(w.NetSales*1.05),Target_Leads:Math.round(w.Leads*1.03)}))
}
async function loadTargetsFromCSV(){
  if(!TARGETS_CSV_URL) return
  try{
    const r=await fetch(TARGETS_CSV_URL); const csv=await r.text()
    const [hdr,...lines]=csv.trim().split(/\r?\n/); const headers=hdr.split(',').map(h=>h.trim()); const h=(n)=>headers.indexOf(n)
    const out={}; for(const line of lines){ if(!line.trim()) continue; const cols=line.split(',')
      const club=(cols[h('Club')]||'Flex').trim(); const row={Club:club,Week:(cols[h('Week')]||'').trim(),Target_NetSales:Number(cols[h('Target_NetSales')]||0),Target_Leads:Number(cols[h('Target_Leads')]||0)}
      if(!row.Week) continue; out[club]=out[club]||[]; out[club].push(row) }
    TARGETS=out
  }catch(e){ console.error('targets csv error', e.message) }
}
if(TARGETS_CSV_URL){ loadTargetsFromCSV(); setInterval(loadTargetsFromCSV, 15*60*1000) }

const latestWeek=(club)=>{ const arr=DATA[club]||[]; return arr.length?arr[arr.length-1].Week:null }

app.get('/health',(req,res)=>res.json({ok:true}))
app.get('/api/weeks',(req,res)=>{ const club=req.query.club||process.env.DEFAULT_CLUB||'Flex'; res.json({club,weeks:DATA[club]||[],latest:latestWeek(club),clubs:Object.keys(DATA)}) })
app.get('/api/targets_week',(req,res)=>{ const club=req.query.club||process.env.DEFAULT_CLUB||'Flex'; res.json({rows:TARGETS[club]||[]}) })
app.get('/api/compare_week',(req,res)=>{
  const club=req.query.club||process.env.DEFAULT_CLUB||'Flex'; const week=req.query.week||latestWeek(club); const baseline=req.query.baseline||'prev_week'
  const rows=DATA[club]||[]; const idx=rows.findIndex(r=>r.Week===week); const primary=rows[idx]||rows[rows.length-1]||{}; let bRow={}
  if(baseline==='prev_week') bRow=rows[idx-1]||{}
  else if(baseline==='prev_year') bRow=rows[Math.max(0,idx-52)]||{}
  else if(baseline==='t4w_avg'){ const slice=rows.slice(Math.max(0,idx-4),idx); const avg=(k)=>Math.round(slice.reduce((a,c)=>a+(c?.[k]||0),0)/Math.max(1,slice.length))
    bRow=slice.length?{Week:'T4W Avg',NetSales:avg('NetSales'),Leads:avg('Leads'),Calls:avg('Calls'),AnswerRate:slice.reduce((a,c)=>a+(c.AnswerRate||0),0)/slice.length,CloseRate:slice.reduce((a,c)=>a+(c.CloseRate||0),0)/slice.length,Contribution:avg('Contribution'),CAC:avg('CAC'),LTV_to_CAC:+(slice.reduce((a,c)=>a+(c.LTV_to_CAC||0),0)/slice.length).toFixed(2),Payback_months:+(slice.reduce((a,c)=>a+(c.Payback_months||0),0)/slice.length).toFixed(1)}:{} }
  res.json({club,week,baseline,primary,baselineRow:baseline==='t4w_avg'?'avg':'week',baseline:bRow})
})

app.post('/api/ai_commentary', async (req,res)=>{
  if(!OPENAI_API_KEY) return res.status(400).json({ error: 'OPENAI_API_KEY not set on server' })
  const {club='Flex',week,baselineType='prev_week',tone='exec'}=req.body||{}
  const info = await (await fetch(`http://localhost:${PORT}/api/compare_week?club=${encodeURIComponent(club)}&week=${encodeURIComponent(week)}&baseline=${encodeURIComponent(baselineType)}`)).json()
  const row = info?.primary||{}
  const sys = tone==='ops' ? "You are a pragmatic gym operations manager. Keep it tactical with next steps."
                           : "You are an executive writing a crisp board-ready weekly summary."
  const user = `Club: ${club}\nWeek: ${week}\nNetSales: ${row.NetSales}\nLeads: ${row.Leads}\nCalls: ${row.Calls}\nAnswerRate: ${row.AnswerRate}\nCloseRate: ${row.CloseRate}\nDigital: IG reach ${row.Digital?.IG_Reach}, followers ${row.Digital?.IG_Followers}, web visitors ${row.Digital?.Web_Visitors}.`
  const r = await fetch('https://api.openai.com/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${OPENAI_API_KEY}`},body:JSON.stringify({model:OPENAI_MODEL,messages:[{role:'system',content:sys},{role:'user',content:user}],temperature:.4})})
  const j = await r.json(); if(!r.ok) return res.status(500).json(j); res.json({text:j.choices?.[0]?.message?.content||''})
})

app.listen(PORT,()=>console.log(`Flex LASER v4.7.6 server on :${PORT}`))
