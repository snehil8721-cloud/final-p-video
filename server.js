require('dotenv').config();
const express=require('express');const multer=require('multer');const fs=require('fs');const path=require('path');const {google}=require('googleapis');
const app=express();app.set('trust proxy',1);const PORT=process.env.PORT||3000;const DATA_DIR=process.env.DATA_DIR||path.join(__dirname,'data');const DATA=path.join(DATA_DIR,'videos.json');const VIEWS=path.join(DATA_DIR,'views.json');
const LEGACY_IDS=new Set(['1L5g-m4LY3KxbB_cITGwc04HdEMLZvtfP','1Kaqj9y1_RkQSfbEpm9VrSbIeagRYSH4a','18yuCzwnZ5WZMCzQOocZgZ2J5ix9fP-0N','1QTj2KtxCGra3j6S3hBu22kEZfJX0JGXr','13KKHg2CNIygu8tjd4Cbr0yWZtfRl1zxP','1mFBGOFjUkopnodQBcule5hJ0uKHW-wCJ','1uMMzFIKTV_Tz2m0YzoyY_zqzsxjriQav']);
fs.mkdirSync(path.dirname(DATA),{recursive:true});
if(!fs.existsSync(DATA))fs.writeFileSync(DATA,'[]');
const THUMBS=path.join(DATA_DIR,'thumbs');fs.mkdirSync(THUMBS,{recursive:true});
const OVR=path.join(DATA_DIR,'overrides.json');
function readOvr(){try{return JSON.parse(fs.readFileSync(OVR,'utf8'))}catch(e){return {}}}function writeOvr(x){fs.writeFileSync(OVR,JSON.stringify(x,null,2));scheduleSave()}
function thumbVer(id){try{return Math.floor(fs.statSync(path.join(THUMBS,id+'.jpg')).mtimeMs)}catch(e){return 0}}
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:2*1024*1024*1024}});
function read(){return JSON.parse(fs.readFileSync(DATA,'utf8'))}function write(x){fs.writeFileSync(DATA,JSON.stringify(x,null,2));scheduleSave()}
function readViews(){return fs.existsSync(VIEWS)?JSON.parse(fs.readFileSync(VIEWS,'utf8')):{}}function writeViews(x){fs.writeFileSync(VIEWS,JSON.stringify(x,null,2));scheduleSave()}
function videoList(){const views=readViews();return read().map(v=>({...v,views:views[v.id]??v.views??0,thumbnail:thumbVer(v.id)?`/thumbs/${v.id}.jpg?v=${thumbVer(v.id)}`:(v.thumbnail||`https://drive.google.com/thumbnail?id=${v.id}&sz=w640`)}))}
function oauth(){return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET,process.env.GOOGLE_REDIRECT_URI)}
function drive(){const o=oauth();o.setCredentials({refresh_token:process.env.GOOGLE_REFRESH_TOKEN});return google.drive({version:'v3',auth:o})}


// ---- Persistent state in Google Drive (added) ----
// Render free tier has no disk, so titles/views kept only in local files reset
// on every restart. Keep one small JSON file in the Drive folder with the
// video list (titles), view counts and overrides; load it on startup and
// save it back (debounced) whenever something changes.
let stateFileId=null,stateLoaded=false,stateLoadPromise=null,saveTimer=null,saving=false,saveDirty=false;
async function findStateFile(){
 const folder=process.env.GOOGLE_DRIVE_FOLDER_ID;
 const q=folder?`name='streamhub-state.json' and '${folder}' in parents and trashed=false`:`name='streamhub-state.json' and trashed=false`;
 const l=await drive().files.list({q,fields:'files(id)',pageSize:1,supportsAllDrives:true,includeItemsFromAllDrives:true});
 return l.data.files?.[0]?.id||null}
async function ensureStateLoaded(){
 if(stateLoaded||!process.env.GOOGLE_REFRESH_TOKEN)return;
 if(stateLoadPromise)return stateLoadPromise;
 stateLoadPromise=(async()=>{
  try{
   stateFileId=await findStateFile();
   if(stateFileId){
    const r=await drive().files.get({fileId:stateFileId,alt:'media',supportsAllDrives:true},{responseType:'text'});
    const st=typeof r.data==='string'?JSON.parse(r.data):r.data;
    if(Array.isArray(st.videos))fs.writeFileSync(DATA,JSON.stringify(st.videos,null,2));
    if(st.views&&typeof st.views==='object')fs.writeFileSync(VIEWS,JSON.stringify(st.views,null,2));
    if(st.overrides&&typeof st.overrides==='object')fs.writeFileSync(OVR,JSON.stringify(st.overrides,null,2));
    if(Array.isArray(st.botUsers))fs.writeFileSync(BOT_USERS,JSON.stringify(st.botUsers,null,2));
    console.log('Loaded saved titles/views from Drive state file');
   }
   stateLoaded=true;
  }catch(e){console.error('Could not load Drive state file',e.response?.data||e.message)}
 })();
 try{await stateLoadPromise}finally{stateLoadPromise=null}
}
function scheduleSave(){
 if(!process.env.GOOGLE_REFRESH_TOKEN||!stateLoaded)return;
 saveDirty=true;clearTimeout(saveTimer);saveTimer=setTimeout(saveStateToDrive,2500)}
async function saveStateToDrive(){
 if(saving)return;saving=true;saveDirty=false;
 try{
  const body=JSON.stringify({videos:read(),views:readViews(),overrides:readOvr(),botUsers:readBotUsers(),savedAt:new Date().toISOString()});
  const media={mimeType:'application/json',body:require('stream').Readable.from([body])};
  if(!stateFileId)stateFileId=await findStateFile();
  if(stateFileId)await drive().files.update({fileId:stateFileId,media,supportsAllDrives:true});
  else{const folder=process.env.GOOGLE_DRIVE_FOLDER_ID;
   const f=await drive().files.create({requestBody:{name:'streamhub-state.json',parents:folder?[folder]:undefined},media,fields:'id',supportsAllDrives:true});
   stateFileId=f.data.id}
 }catch(e){console.error('Could not save state to Drive',e.response?.data||e.message)}
 finally{saving=false;if(saveDirty)scheduleSave()}
}

// ---- Recover uploads from Drive (added): if the server restarted and the
// local list reset (e.g. Render free tier has no disk), uploaded videos are
// still in the Drive folder, so bring back any that are missing from the list.
let lastRecover=0,recoverPromise=null;
async function recoverUploads(force){
 if(!process.env.GOOGLE_REFRESH_TOKEN)return;
 await ensureStateLoaded();
 if(recoverPromise)return recoverPromise;
 if(!force&&Date.now()-lastRecover<60000)return;
 lastRecover=Date.now();
 recoverPromise=(async()=>{
  try{
   const folder=process.env.GOOGLE_DRIVE_FOLDER_ID;
   const q=folder?`'${folder}' in parents and trashed=false and mimeType contains 'video/'`:`appProperties has { key='sh' } and trashed=false`;
   const l=await drive().files.list({q,fields:'files(id,name,createdTime)',pageSize:100,orderBy:'createdTime desc',supportsAllDrives:true,includeItemsFromAllDrives:true});
   const all=read();let changed=false;
   for(const f of (l.data.files||[]).reverse()){
    if(!all.some(v=>v.id===f.id)){all.unshift({id:f.id,title:String(f.name||'Video').slice(0,150),description:'',url:`https://drive.google.com/file/d/${f.id}/preview`,thumbnail:`https://drive.google.com/thumbnail?id=${f.id}&sz=w640`,views:0,createdAt:f.createdTime||new Date().toISOString()});changed=true}
   }
   if(changed){write(all);console.log('Recovered uploaded videos from Drive:',all.length)}
  }catch(e){console.error('Could not recover uploads from Drive',e.response?.data||e.message)}
 })();
 try{await recoverPromise}finally{recoverPromise=null}
}
app.get('/healthz',(req,res)=>res.json({ok:true}));
app.use(express.static(path.join(__dirname,'public')));
app.get('/api/videos',async(req,res)=>{await recoverUploads();res.json(videoList())});
app.get('/api/views',async(req,res)=>{await ensureStateLoaded();const views=readViews();for(const v of read())views[v.id]??=v.views||0;res.json(views)});
app.post('/api/videos/:id/view',async(req,res)=>{await ensureStateLoaded();if(!/^[\w-]{10,}$/.test(req.params.id))return res.status(400).json({error:'Invalid video ID'});const all=read();const v=all.find(x=>x.id===req.params.id);const views=readViews();views[req.params.id]=(views[req.params.id]??v?.views??0)+1;writeViews(views);res.json({views:views[req.params.id]})});
app.get('/api/videos/:id/stream',async(req,res)=>{
 const id=req.params.id,range=req.headers.range;
 const sfd=req.headers['sec-fetch-dest'],sfs=req.headers['sec-fetch-site'];
 if((sfd&&sfd!=='video'&&sfd!=='empty')||(sfs&&sfs!=='same-origin'))return res.status(403).json({error:'Direct access is not allowed'});
 if(!/^[\w-]{10,}$/.test(id))return res.status(404).json({error:'Video not found'});
