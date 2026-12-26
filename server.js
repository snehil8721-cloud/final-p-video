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
function oauth(){let r=process.env.GOOGLE_REDIRECT_URI||'';
 if(process.env.RENDER_EXTERNAL_URL&&(!r||r.includes('localhost')))r=process.env.RENDER_EXTERNAL_URL.replace(/\/$/,'')+'/oauth2/callback';
 return new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET,r)}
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
 const l=await drive().files.list({q,fields:'files(id,size,modifiedTime)',pageSize:20,supportsAllDrives:true,includeItemsFromAllDrives:true});
 const files=(l.data.files||[]).sort((a,b)=>(Number(b.size)||0)-(Number(a.size)||0));
 return files[0]?.id||null}
async function ensureStateLoaded(){
 if(stateLoaded||!process.env.GOOGLE_REFRESH_TOKEN)return;
 if(stateLoadPromise)return stateLoadPromise;
 stateLoadPromise=(async()=>{
  try{
   stateFileId=await findStateFile();
   if(stateFileId){
    const r=await drive().files.get({fileId:stateFileId,alt:'media',supportsAllDrives:true},{responseType:'text'});
    const st=typeof r.data==='string'?JSON.parse(r.data):r.data;
    if(Array.isArray(st.videos)){const merged=[...st.videos];for(const v of read())if(!merged.some(x=>x.id===v.id))merged.push(v);fs.writeFileSync(DATA,JSON.stringify(merged,null,2))}
    if(st.views&&typeof st.views==='object'){const merged={...readViews()};for(const[k,v]of Object.entries(st.views))merged[k]=Math.max(merged[k]||0,v||0);fs.writeFileSync(VIEWS,JSON.stringify(merged,null,2))}
    if(st.overrides&&typeof st.overrides==='object')fs.writeFileSync(OVR,JSON.stringify(st.overrides,null,2));
    if(Array.isArray(st.botUsers)){const merged=[...st.botUsers];for(const u of readBotUsers())if(!merged.some(x=>x.id===u.id))merged.push(u);fs.writeFileSync(BOT_USERS,JSON.stringify(merged,null,2))}
    if(Array.isArray(st.broadcasts))fs.writeFileSync(BROADCASTS,JSON.stringify(st.broadcasts,null,2));
    if(Number.isInteger(st.photoNotifyCount))fs.writeFileSync(PHOTO_COUNT,JSON.stringify(st.photoNotifyCount));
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
 if(saving)return;
 if(!read().length&&stateFileId){console.error('Refusing to save empty video list over saved state');return}
 saving=true;saveDirty=false;
 try{
  const body=JSON.stringify({videos:read(),views:readViews(),overrides:readOvr(),botUsers:readBotUsers(),broadcasts:readBroadcasts(),photoNotifyCount:readPhotoCount(),savedAt:new Date().toISOString()});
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
   const l=await drive().files.list({q,fields:'files(id,name,createdTime,mimeType)',pageSize:1000,orderBy:'createdTime desc',supportsAllDrives:true,includeItemsFromAllDrives:true});
   const all=read();let changed=false;
   for(const f of (l.data.files||[]).reverse()){
    if(!all.some(v=>v.id===f.id)){all.unshift({id:f.id,title:String(f.name||'Video').slice(0,150),description:'',url:`https://drive.google.com/file/d/${f.id}/preview`,thumbnail:`https://drive.google.com/thumbnail?id=${f.id}&sz=w640`,views:0,createdAt:f.createdTime||new Date().toISOString()});changed=true}
   }
   try{const pf=await ppPhotoFolder();
    const pl=await drive().files.list({q:`'${pf}' in parents and trashed=false and mimeType contains 'image/'`,fields:'files(id,name,createdTime)',pageSize:1000,orderBy:'createdTime desc',supportsAllDrives:true,includeItemsFromAllDrives:true});
    for(const f of (pl.data.files||[]).reverse()){
     if(!all.some(v=>v.id===f.id)){all.unshift({id:f.id,title:String(f.name||'Photo').slice(0,150),category:'nsw',kind:'photo',description:'',url:`https://drive.google.com/file/d/${f.id}/preview`,thumbnail:`https://drive.google.com/thumbnail?id=${f.id}&sz=w640`,views:0,createdAt:f.createdTime||new Date().toISOString()});changed=true}
    }}catch(e){console.error('Could not recover photos',e.message)}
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
 if(!LEGACY_IDS.has(id)&&!read().some(v=>v.id===id))await recoverUploads(true);
 if(!LEGACY_IDS.has(id)&&!read().some(v=>v.id===id))return res.status(404).json({error:'Video not found'});
 if(range&&!/^bytes=\d*-\d*$/.test(range))return res.status(416).json({error:'Invalid video range'});
 if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET)return res.status(503).json({error:'Google OAuth is not configured. Fill in the Google client ID and secret in .env, then restart StreamHub.'});
 if(!process.env.GOOGLE_REFRESH_TOKEN)return res.status(503).json({error:'Google Drive is not authorized. Visit /oauth2/start, save the returned refresh token in .env, then restart StreamHub.'});
 try{
  const d=drive();
  const file=await d.files.get({fileId:id,fields:'mimeType,size'});
  const options={responseType:'stream'};
  if(range)options.headers={Range:range};
  const media=await d.files.get({fileId:id,alt:'media'},options);
  const contentRange=media.headers?.['content-range'];
  const contentLength=media.headers?.['content-length'];
  res.status(contentRange?206:(media.status||200));
  res.set('Content-Type',file.data.mimeType||'application/octet-stream');
  res.set('Content-Disposition','inline');
  res.set('X-Content-Type-Options','nosniff');
  res.set('Accept-Ranges','bytes');
  res.set('Cache-Control','private, no-store');
  if(contentRange)res.set('Content-Range',contentRange);
  if(contentLength)res.set('Content-Length',contentLength);
  else if(!contentRange&&file.data.size)res.set('Content-Length',file.data.size);
  media.data.on('error',e=>{
   console.error('Video stream failed',e);
   if(!res.headersSent)res.status(502).json({error:'Video stream failed. Check Google Drive access and try again.'});
   else res.destroy(e);
  });
  res.on('close',()=>{if(!res.writableEnded)media.data.destroy()});
  media.data.pipe(res);
 }catch(e){
  console.error('Could not stream video from Google Drive',e);
  if(!res.headersSent){
   const status=e.response?.status||e.code;
   const message=status===401||status===403
    ?'Google Drive denied access. Reauthorize the server with the Drive read permission.'
    :status===404?'Video was not found in the authorized Google Drive account.':'Could not stream video. Check server configuration and Google Drive access.';
   res.status(status===401||status===403||status===404?status:502).json({error:message});
  }
 }
});
app.get('/oauth2/start',(req,res)=>{const o=oauth();res.redirect(o.generateAuthUrl({access_type:'offline',scope:['https://www.googleapis.com/auth/drive.file','https://www.googleapis.com/auth/drive.readonly'],prompt:'consent'}))});
app.get('/oauth2/callback',async(req,res)=>{try{const o=oauth();const {tokens}=await o.getToken(req.query.code);let saved='';if(tokens.refresh_token){process.env.GOOGLE_REFRESH_TOKEN=tokens.refresh_token;try{const f=path.join(__dirname,'.env');let t=fs.existsSync(f)?fs.readFileSync(f,'utf8'):'';t=/^GOOGLE_REFRESH_TOKEN=.*$/m.test(t)?t.replace(/^GOOGLE_REFRESH_TOKEN=.*$/m,()=>'GOOGLE_REFRESH_TOKEN='+tokens.refresh_token):t+(t&&!t.endsWith('\n')?'\n':'')+'GOOGLE_REFRESH_TOKEN='+tokens.refresh_token+'\n';fs.writeFileSync(f,t);saved='AUTHORIZED. The token was saved to .env automatically and is already active - uploads work now, no restart needed.\n\n'}catch(e){console.error('Could not save token to .env',e)}}res.type('text').send(saved+'Copy this refresh token into GOOGLE_REFRESH_TOKEN in .env:\n\n'+tokens.refresh_token)}catch(e){res.status(500).send(e.message)}});
app.post('/api/upload',requireAdmin,upload.single('video'),async(req,res)=>{try{await ensureStateLoaded();if(!req.file)return res.status(400).json({error:'Video is required'});const d=drive();const folder=req.body.kind==='photo'?await ppPhotoFolder():(process.env.GOOGLE_DRIVE_FOLDER_ID||undefined);const file=await d.files.create({requestBody:{name:req.file.originalname,parents:folder?[folder]:undefined},media:{mimeType:req.file.mimetype,body:require('stream').Readable.from(req.file.buffer)},fields:'id,name,webViewLink'});const item={id:file.data.id,title:req.body.title||req.file.originalname,category:req.body.kind==='photo'?'nsw':(req.body.category==='viral'?'viral':'main'),kind:req.body.kind==='photo'?'photo':'video',description:req.body.description||'',url:`https://drive.google.com/file/d/${file.data.id}/preview`,thumbnail:`https://drive.google.com/thumbnail?id=${file.data.id}&sz=w640`,views:0,createdAt:new Date().toISOString()};const all=read();all.unshift(item);write(all);res.json(item);item.kind==='photo'?notifyNewPhoto():notifyNewVideo(item)}catch(e){console.error(e);res.status(500).json({error:'Google Drive upload failed. Check server configuration.'})}});
// ---- Direct-to-Drive resumable upload (added) ----
// The server only creates a one-file upload session in YOUR Drive folder; the browser then sends the video
// to Drive in chunks. Visitors never get Drive access and big files never sit in server memory.
const crypto=require('crypto');
const MAX_UPLOAD_BYTES=2*1024*1024*1024;
function allowedOrigin(req){const o=req.headers.origin;if(!o)return undefined;const extra=(process.env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean);try{if(new URL(o).host===req.get('host')||extra.includes(o))return o}catch(e){}return undefined}

let ppFolderId=null;
async function ppPhotoFolder(){
 if(ppFolderId)return ppFolderId;
 const d=drive();const parent=process.env.GOOGLE_DRIVE_FOLDER_ID||undefined;
 const q=`name='PP Photo' and mimeType='application/vnd.google-apps.folder' and trashed=false`+(parent?` and '${parent}' in parents`:'');
 const l=await d.files.list({q,fields:'files(id)',pageSize:1,supportsAllDrives:true,includeItemsFromAllDrives:true});
 if(l.data.files?.[0])return ppFolderId=l.data.files[0].id;
 const f=await d.files.create({requestBody:{name:'PP Photo',mimeType:'application/vnd.google-apps.folder',parents:parent?[parent]:undefined},fields:'id',supportsAllDrives:true});
 return ppFolderId=f.data.id}
app.post('/api/upload/session',requireAdmin,express.json({limit:'10kb'}),async(req,res)=>{
 try{
  const {name,size,mimeType,kind}=req.body||{};const bytes=Number(size);
  if(typeof name!=='string'||!name.trim()||name.length>200)return res.status(400).json({error:'Invalid file name'});
  if(typeof mimeType!=='string'||!/^(video|image)\/[\w.+-]+$/.test(mimeType))return res.status(400).json({error:'Only video or photo files can be uploaded'});
  if(!Number.isInteger(bytes)||bytes<=0||bytes>MAX_UPLOAD_BYTES)return res.status(400).json({error:'Video must be smaller than 2 GB'});
  if(!process.env.GOOGLE_CLIENT_ID||!process.env.GOOGLE_CLIENT_SECRET||!process.env.GOOGLE_REFRESH_TOKEN)return res.status(503).json({error:'Google Drive is not authorized on the server yet.'});
  const token=crypto.randomBytes(16).toString('hex');
  const o=oauth();o.setCredentials({refresh_token:process.env.GOOGLE_REFRESH_TOKEN});
  const folder=kind==='photo'?await ppPhotoFolder():(process.env.GOOGLE_DRIVE_FOLDER_ID||undefined);
  const headers={'X-Upload-Content-Type':mimeType,'X-Upload-Content-Length':String(bytes)};
  const origin=allowedOrigin(req);if(origin)headers.Origin=origin;
  const r=await o.request({url:'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true',method:'POST',headers,data:{name:name.trim(),parents:folder?[folder]:undefined,appProperties:{sh:token}}});
  const uploadUrl=r.headers?.location;if(!uploadUrl)throw new Error('Drive did not return an upload URL');
  res.json({uploadUrl,token});
 }catch(e){console.error('Could not start Drive upload session',e.response?.data||e);res.status(500).json({error:'Could not start upload: '+((e.response?.data?.error?.message)||e.message||'Check Google Drive folder and authorization.')})}
});
app.post('/api/upload/complete',requireAdmin,express.json({limit:'10kb'}),async(req,res)=>{
 try{await ensureStateLoaded();
  const {token,title,description,category,kind}=req.body||{};
  if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token))return res.status(400).json({error:'Invalid upload token'});
  const d=drive();
  const l=await d.files.list({q:`appProperties has { key='sh' and value='${token}' } and trashed=false`,fields:'files(id,name)',pageSize:1,supportsAllDrives:true,includeItemsFromAllDrives:true});
  const f=l.data.files?.[0];if(!f)return res.status(404).json({error:'Uploaded video was not found in Google Drive'});
  const all=read();const existing=all.find(v=>v.id===f.id);if(existing)return res.json(existing);
  const item={id:f.id,title:String(title||f.name).slice(0,150),category:kind==='photo'?'nsw':(category==='viral'?'viral':'main'),kind:kind==='photo'?'photo':'video',description:String(description||'').slice(0,300),url:`https://drive.google.com/file/d/${f.id}/preview`,thumbnail:`https://drive.google.com/thumbnail?id=${f.id}&sz=w640`,views:0,createdAt:new Date().toISOString()};
  all.unshift(item);write(all);res.json(item);item.kind==='photo'?notifyNewPhoto():notifyNewVideo(item);serverThumb(f.id).catch(()=>{});
 }catch(e){console.error('Could not finish upload',e.response?.data||e);res.status(500).json({error:'Upload finished but could not be added to StreamHub.'})}
});
// ---- Auto thumbnails (added): the browser captures a frame from the video and the server stores it ----
app.use('/thumbs',express.static(THUMBS,{maxAge:'1d'}));
app.post('/api/videos/:id/thumbnail',express.json({limit:'700kb'}),(req,res)=>{
 const id=req.params.id;
 if(!/^[\w-]{10,}$/.test(id)||(!LEGACY_IDS.has(id)&&!read().some(v=>v.id===id)))return res.status(404).json({error:'Video not found'});
 const file=path.join(THUMBS,id+'.jpg');
 if(fs.existsSync(file))return res.json({ok:true,existing:true});
 const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(req.body?.image||'');
 if(!m)return res.status(400).json({error:'Invalid image'});
 const buf=Buffer.from(m[1],'base64');
 if(buf.length<500||buf.length>600000||buf[0]!==0xFF||buf[1]!==0xD8||buf[2]!==0xFF)return res.status(400).json({error:'Invalid image'});
 fs.writeFileSync(file,buf);res.json({ok:true});
});
// ---- Admin panel (added): password login, edit/delete/hide videos, change thumbnails ----
if(!process.env.ADMIN_PASSWORD){const pw=crypto.randomBytes(9).toString('base64url');process.env.ADMIN_PASSWORD=pw;
 try{const f=path.join(__dirname,'.env');const t=fs.existsSync(f)?fs.readFileSync(f,'utf8'):'';fs.appendFileSync(f,(t&&!t.endsWith('\n')?'\n':'')+'ADMIN_PASSWORD='+pw+'\n');console.log(`\n*** Admin password created and saved in .env:   ${pw}   (open /admin) ***\n`)}
 catch(e){console.log(`\n*** Admin password (this run only):   ${pw}   (open /admin) ***\n`)}}
const ADMIN_SESS=new Map(),LOGIN_FAILS=new Map();
function sha(x){return crypto.createHash('sha256').update(String(x)).digest()}
function adminOk(req){const c=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('sh_admin='));const t=c?c.slice(9):'';const e=t&&ADMIN_SESS.get(t);if(!e)return false;if(e<Date.now()){ADMIN_SESS.delete(t);return false}return true}
function requireAdmin(req,res,next){
 if(!process.env.ADMIN_PASSWORD)return res.status(503).json({error:'Admin is not set up. Add ADMIN_PASSWORD to .env and restart the server.'});
 if(!adminOk(req))return res.status(401).json({error:'Please log in'});
 const o=req.headers.origin;if(o&&req.method!=='GET'){try{if(new URL(o).host!==req.get('host'))return res.status(403).json({error:'Bad origin'})}catch(e){return res.status(403).json({error:'Bad origin'})}}
 next()}
app.get('/admin',(req,res)=>{res.set('Cache-Control','no-store');res.sendFile(path.join(__dirname,'public','admin.html'))});
app.get('/api/admin/me',async(req,res)=>{await ensureStateLoaded();res.json({configured:!!process.env.ADMIN_PASSWORD,loggedIn:!!process.env.ADMIN_PASSWORD&&adminOk(req),ffmpeg:HAS_FFMPEG,bot:!!BOT_TOKEN,botUsers:readBotUsers().length,webapp:webAppUrl()})});
app.post('/api/admin/login',express.json({limit:'2kb'}),(req,res)=>{
 if(!process.env.ADMIN_PASSWORD)return res.status(503).json({error:'Add ADMIN_PASSWORD to .env and restart the server.'});
 const ip=req.ip||'x',now=Date.now(),f=LOGIN_FAILS.get(ip)||{n:0,t:0};
 if(f.n>=5&&now-f.t<15*60*1000)return res.status(429).json({error:'Too many wrong attempts. Try again in 15 minutes.'});
 if(!crypto.timingSafeEqual(sha(req.body?.password||''),sha(process.env.ADMIN_PASSWORD))){LOGIN_FAILS.set(ip,{n:(now-f.t<15*60*1000?f.n:0)+1,t:now});return res.status(401).json({error:'Wrong password'})}
 LOGIN_FAILS.delete(ip);const t=crypto.randomBytes(24).toString('hex');ADMIN_SESS.set(t,now+12*3600*1000);
 res.setHeader('Set-Cookie',`sh_admin=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${(req.secure||req.headers['x-forwarded-proto']==='https')?'; Secure':''}`);res.json({ok:true})});
app.post('/api/admin/logout',(req,res)=>{const c=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('sh_admin='));if(c)ADMIN_SESS.delete(c.slice(9));res.setHeader('Set-Cookie','sh_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');res.json({ok:true})});
// public: edits to the 7 old videos + which videos have a stored thumbnail
app.get('/api/overrides',(req,res)=>{const thumbs={};for(const id of [...LEGACY_IDS,...read().map(v=>v.id)]){const v=thumbVer(id);if(v)thumbs[id]=v}res.json({overrides:readOvr(),thumbs})});
const known=id=>/^[\w-]{10,}$/.test(id)&&(LEGACY_IDS.has(id)||read().some(v=>v.id===id));
app.put('/api/admin/videos/:id',requireAdmin,express.json({limit:'10kb'}),async(req,res)=>{await ensureStateLoaded();
 const id=req.params.id,b=req.body||{};const all=read();const v=all.find(x=>x.id===id);
 if(v){if(typeof b.title==='string'&&b.title.trim())v.title=b.title.trim().slice(0,150);if(typeof b.description==='string')v.description=b.description.slice(0,300);if(b.category==='nsw'||b.category==='main'||b.category==='viral')v.category=b.category;write(all);return res.json(v)}
 if(LEGACY_IDS.has(id)){const o=readOvr(),e=o[id]||{};
  if(typeof b.title==='string'){if(b.title.trim())e.title=b.title.trim().slice(0,150);else delete e.title}
  if(typeof b.description==='string')e.description=b.description.slice(0,300);if(b.category==='nsw'||b.category==='main'||b.category==='viral')e.category=b.category;
  if(typeof b.hidden==='boolean')e.hidden=b.hidden;
  o[id]=e;writeOvr(o);return res.json(e)}
 res.status(404).json({error:'Video not found'})});
app.delete('/api/admin/videos/:id',requireAdmin,async(req,res)=>{await ensureStateLoaded();
 const id=req.params.id,all=read(),i=all.findIndex(x=>x.id===id);
 if(i<0)return LEGACY_IDS.has(id)?res.status(400).json({error:'Old videos cannot be deleted here. Use Hide instead.'}):res.status(404).json({error:'Video not found'});
 all.splice(i,1);write(all);
 try{fs.unlinkSync(path.join(THUMBS,id+'.jpg'))}catch(e){}
 try{const vw=readViews();delete vw[id];writeViews(vw)}catch(e){}
 let trashed=true;try{await drive().files.update({fileId:id,requestBody:{trashed:true},supportsAllDrives:true})}catch(e){trashed=false;console.error('Could not move Drive file to trash',e.response?.data||e.message)}
 res.json({ok:true,trashed})});
function parseJpegDataUrl(x){const m=/^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(x||'');if(!m)return null;const b=Buffer.from(m[1],'base64');return(b.length<500||b.length>600000||b[0]!==0xFF||b[1]!==0xD8||b[2]!==0xFF)?null:b}

app.post('/api/admin/broadcast',requireAdmin,express.json({limit:'10kb'}),async(req,res)=>{
 const text=String(req.body?.text||'').trim().slice(0,3000);
 if(!text)return res.status(400).json({error:'Message likho pehle'});
 if(!BOT_TOKEN)return res.status(503).json({error:'Bot token set nahi hai'});
 try{const r=await broadcastToBotUsers(text);res.json(r)}
 catch(e){console.error('Broadcast failed',e);res.status(500).json({error:'Message bhejne me dikkat aayi'})}});

app.get('/api/admin/broadcasts',requireAdmin,async(req,res)=>{await ensureStateLoaded();
 res.json(readBroadcasts().map(b=>({id:b.id,text:b.text,at:b.at,count:(b.messages||[]).length,deleted:!!b.deleted})))});
app.post('/api/admin/broadcasts/:id/delete',requireAdmin,async(req,res)=>{
 await ensureStateLoaded();
 const all=readBroadcasts();const rec=all.find(b=>b.id===req.params.id);
 if(!rec)return res.status(404).json({error:'Message nahi mila'});
 if(rec.deleted)return res.json({deleted:0,already:true});
 let deleted=0,failed=0;
 for(const m of rec.messages||[]){
  try{await tg('deleteMessage',{chat_id:m.chatId,message_id:m.messageId});deleted++}
  catch(e){failed++}
  await new Promise(r=>setTimeout(r,60));
 }
 rec.deleted=true;rec.messages=[];writeBroadcasts(all);
 res.json({deleted,failed})});
app.post('/api/admin/videos/:id/thumbnail',requireAdmin,express.json({limit:'700kb'}),(req,res)=>{
 if(!known(req.params.id))return res.status(404).json({error:'Video not found'});
 const b=parseJpegDataUrl(req.body?.image);if(!b)return res.status(400).json({error:'Invalid image'});
 fs.writeFileSync(path.join(THUMBS,req.params.id+'.jpg'),b);res.json({ok:true,v:thumbVer(req.params.id)})});
app.post('/api/admin/videos/:id/thumbnail/auto',requireAdmin,express.json({limit:'2kb'}),async(req,res)=>{
 if(!known(req.params.id))return res.status(404).json({error:'Video not found'});
 if(!HAS_FFMPEG)return res.status(501).json({error:'ffmpeg is not installed on this computer'});
 const t=Math.max(0,Math.min(36000,Number(req.body?.time)||0));
 const ok=await serverThumb(req.params.id,t,true);ok?res.json({ok:true,v:thumbVer(req.params.id)}):res.status(500).json({error:'Could not create thumbnail'})});
app.delete('/api/admin/videos/:id/thumbnail',requireAdmin,async(req,res)=>{
 if(!known(req.params.id))return res.status(404).json({error:'Video not found'});
 try{fs.unlinkSync(path.join(THUMBS,req.params.id+'.jpg'))}catch(e){}
 const regenerated=HAS_FFMPEG?await serverThumb(req.params.id):false;res.json({ok:true,regenerated,v:thumbVer(req.params.id)})});

// ---- Fast server-side thumbnails with ffmpeg (added): reads only a few KB around one frame, like YouTube ----
const {spawn,spawnSync}=require('child_process');
const FFMPEG=process.env.FFMPEG_PATH||'ffmpeg';
const HAS_FFMPEG=(()=>{try{return spawnSync(FFMPEG,['-version'],{timeout:5000}).status===0}catch(e){return false}})();
const DRIVE_MEDIA_BASE=process.env.DRIVE_MEDIA_BASE||'https://www.googleapis.com/drive/v3/files';
function runFfmpeg(args,ms=40000){return new Promise(resolve=>{let p,err='';try{p=spawn(FFMPEG,args,{stdio:['ignore','ignore','pipe']})}catch(e){return resolve(false)}p.stderr.on('data',d=>{err+=d});const t=setTimeout(()=>p.kill('SIGKILL'),ms);p.on('error',()=>{clearTimeout(t);resolve(false)});p.on('close',c=>{clearTimeout(t);if(c!==0)console.warn('ffmpeg failed:',err.slice(-300));resolve(c===0)})})}
async function ffmpegFrame(input,headers,seconds,out){const tmp=out+'.tmp.jpg';for(const ss of seconds>0?[seconds,0]:[0]){const a=['-hide_banner','-loglevel','error','-y'];if(headers)a.push('-headers',headers);a.push('-ss',String(ss),'-i',input,'-frames:v','1','-vf','scale=640:-2','-q:v','4',tmp);const ok=await runFfmpeg(a);if(ok&&fs.existsSync(tmp)&&fs.statSync(tmp).size>500){fs.renameSync(tmp,out);return true}try{fs.unlinkSync(tmp)}catch(e){}}return false}
let thumbJobs=Promise.resolve();
function serverThumb(id,seconds=3,force=false){const job=thumbJobs.then(async()=>{if(!HAS_FFMPEG||!/^[\w-]{10,}$/.test(id))return false;const out=path.join(THUMBS,id+'.jpg');if(!force&&fs.existsSync(out))return true;if(!process.env.GOOGLE_REFRESH_TOKEN)return false;
 try{const o=oauth();o.setCredentials({refresh_token:process.env.GOOGLE_REFRESH_TOKEN});const {token}=await o.getAccessToken();return await ffmpegFrame(`${DRIVE_MEDIA_BASE}/${id}?alt=media`,`Authorization: Bearer ${token}\r\n`,seconds,out)}catch(e){console.warn('Server thumbnail failed for',id,e.message);return false}});thumbJobs=job.catch(()=>{});return job}
if(HAS_FFMPEG)setTimeout(()=>{for(const id of [...read().map(v=>v.id),...LEGACY_IDS])serverThumb(id).catch(()=>{})},1500);
else console.log('ffmpeg not found: thumbnails will be made in the browser instead. Install ffmpeg for instant thumbnails.');
console.log(process.env.ADMIN_PASSWORD?'Admin panel: /admin':'Admin panel is OFF: add ADMIN_PASSWORD to .env');

// ---- Telegram bot + Mini App (added) ----
// /start -> welcome message with an "Open" button that opens this website inside Telegram.
// Uses long polling, so it works from your own computer (only the website itself needs a public https address).
const https=require('https'),http=require('http');
const BOT_TOKEN=(process.env.BOT_TOKEN||'').trim();
const TG_BASE=(process.env.TELEGRAM_API_BASE||'https://api.telegram.org').replace(/\/$/,'');
const BOT_USERS=path.join(DATA_DIR,'bot-users.json');
const webAppUrl=()=>(process.env.WEBAPP_URL||process.env.RENDER_EXTERNAL_URL||'').trim().replace(/\/$/,'');
function readBotUsers(){try{return JSON.parse(fs.readFileSync(BOT_USERS,'utf8'))}catch(e){return []}}
function tg(method,params={}){return new Promise((resolve,reject)=>{
 const u=new URL(`${TG_BASE}/bot${BOT_TOKEN}/${method}`),body=JSON.stringify(params),lib=u.protocol==='http:'?http:https;
 const r=lib.request(u,{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{let d='';res.on('data',c=>{d+=c});res.on('end',()=>{try{const j=JSON.parse(d);j.ok?resolve(j.result):reject(Object.assign(new Error(j.description||'Telegram error'),{code:j.error_code}))}catch(e){reject(e)}})});
 r.setTimeout(70000,()=>r.destroy(new Error('timeout')));r.on('error',reject);r.end(body)})}
function openKeyboard(){const u=webAppUrl();return u?{inline_keyboard:[[{text:process.env.BOT_BUTTON_TEXT||'▶ Open StreamHub',web_app:{url:u}}]]}:undefined}

// ---- Bot broadcast (added): message everyone who started the bot ----
const BROADCASTS=path.join(DATA_DIR,'broadcasts.json');
function readBroadcasts(){try{return JSON.parse(fs.readFileSync(BROADCASTS,'utf8'))}catch(e){return[]}}
function writeBroadcasts(b){fs.writeFileSync(BROADCASTS,JSON.stringify(b.slice(0,20),null,2));scheduleSave()}
async function broadcastToBotUsers(text){
 if(!BOT_TOKEN)return{sent:0,failed:0,total:0};
 await ensureStateLoaded();
 const users=readBotUsers();let sent=0,failed=0;const dead=new Set();const delivered=[];
 for(const u of users){
  try{const m=await tg('sendMessage',{chat_id:u.id,text,reply_markup:openKeyboard()});sent++;if(m&&m.message_id)delivered.push({chatId:u.id,messageId:m.message_id})}
  catch(e){failed++;if(e.code===403)dead.add(u.id)}
  await new Promise(r=>setTimeout(r,60));
 }
 if(dead.size){fs.writeFileSync(BOT_USERS,JSON.stringify(users.filter(u=>!dead.has(u.id)),null,2));scheduleSave()}
 const rec={id:Date.now().toString(36),text:text.slice(0,300),at:new Date().toISOString(),messages:delivered,deleted:false};
 if(delivered.length)writeBroadcasts([rec,...readBroadcasts()]);
 return{sent,failed,total:users.length,id:rec.id}}
function notifyNewVideo(item){
 broadcastToBotUsers(`🎬 New Video Uploaded!\n\nHey everyone! A new video is now live. 🔥\n\nTap the button below to watch it now. 👇`).catch(e=>console.error('New video broadcast failed',e.message))}
const PHOTO_COUNT=path.join(DATA_DIR,'photo-count.json');
function readPhotoCount(){try{return JSON.parse(fs.readFileSync(PHOTO_COUNT,'utf8'))||0}catch(e){return 0}}
function notifyNewPhoto(){
 const count=readPhotoCount()+1;
 fs.writeFileSync(PHOTO_COUNT,JSON.stringify(count));scheduleSave();
 if(count%10!==0)return;
 broadcastToBotUsers(`🎬 New NSFW Uploaded!\nHey everyone! A new NSFW photo is now available. 🔥\nTap the button below to check it out! 👇`).catch(e=>console.error('New photo broadcast failed',e.message))}
async function handleUpdate(up){
 const m=up.message;if(!m||!m.from||!m.chat||m.chat.type!=='private')return;
 await ensureStateLoaded();
 const users=readBotUsers();
 if(!users.some(x=>x.id===m.from.id)){users.push({id:m.from.id,name:[m.from.first_name,m.from.last_name].filter(Boolean).join(' '),username:m.from.username||'',joined:new Date().toISOString()});fs.writeFileSync(BOT_USERS,JSON.stringify(users,null,2));scheduleSave()}
 const kb=openKeyboard();
 if(!kb||!/^https:\/\//.test(webAppUrl()))return tg('sendMessage',{chat_id:m.chat.id,text:'The site is not available right now. Please try again later.'});
 await tg('sendMessage',{chat_id:m.chat.id,text:process.env.BOT_WELCOME||'Welcome to StreamHub! 🎬\n\nTap the button below to start watching.',reply_markup:kb})}
async function startBot(){
 if(!BOT_TOKEN){console.log('Telegram bot is OFF: add BOT_TOKEN and WEBAPP_URL to .env');return}
 try{
  const me=await tg('getMe');console.log(`Telegram bot: @${me.username}`);
  await tg('deleteWebhook').catch(()=>{});
  const u=webAppUrl();
  if(/^https:\/\//.test(u)){await tg('setChatMenuButton',{menu_button:{type:'web_app',text:process.env.BOT_MENU_TEXT||'Open',web_app:{url:u}}});console.log('Mini App opens:',u)}
  else console.log('WEBAPP_URL must be a public https:// address (Telegram cannot open localhost). Use a tunnel, see README.');
  await tg('setMyCommands',{commands:[{command:'start',description:'Open StreamHub'}]}).catch(()=>{});
  if(process.env.BOT_DESCRIPTION)await tg('setMyDescription',{description:process.env.BOT_DESCRIPTION}).catch(()=>{});
 }catch(e){console.error('Telegram bot could not start:',e.message);return}
 let offset=0;
 for(;;){try{const ups=await tg('getUpdates',{offset,timeout:30,allowed_updates:['message']});for(const up of ups){offset=up.update_id+1;handleUpdate(up).catch(e=>console.error('Bot update failed:',e.message))}}
  catch(e){console.error('Telegram polling error:',e.message);await new Promise(r=>setTimeout(r,e.code===409?30000:5000))}}}
startBot();
app.listen(PORT,'0.0.0.0',()=>console.log(`StreamHub running on http://localhost:${PORT}`));
