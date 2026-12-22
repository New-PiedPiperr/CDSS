// Fill age gaps only: hip groin 41-45 (OA 46+ / FAI below 41), cervical age 40
// (disc below 40 / spondylosis above 40). Septic arthritis ungated (emergency).
const fs=require('fs'),path=require('path');
const edit=(f,fn)=>{const fp=path.join(__dirname,'..','public','rules',f);const d=JSON.parse(fs.readFileSync(fp));fn(d);fs.writeFileSync(fp,JSON.stringify(d,null,2)+'\n');};
edit('Hip Region.json',d=>{const c=d.conditions.find(x=>x.name==='Hip Osteoarthritis');if(c)c.entry_criteria=[{type:'age',description:'Age 41 years and older'}];});
edit('Cervical Region.json',d=>{const c=d.conditions.find(x=>x.name==='Cervical Spondylosis');for(const cr of c?.entry_criteria||[])if(/above/.test(cr.description))cr.description='Age (above 39 years)';});
edit('Knee Region.json',d=>{for(const c of d.conditions)if(/septic/i.test(c.name))c.entry_criteria=[];});
console.log('age gaps filled');
