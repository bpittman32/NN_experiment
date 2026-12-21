/* charkit.js - loads KayKit characters and turns each into one animated mesh.
   A character's skinned parts, its hat or helmet and its chosen weapons are merged into a single
   SkinnedMesh (plus one for glowing eyes), so each character on screen costs one or two draw calls. */
(function(){
'use strict';
var loader=new THREE.GLTFLoader();
var cache={};
/* All models come in one bundle file (one request, retried with progress), then each is parsed as often as needed. */
var bundle=null;
function loadBundle(url,onProgress){var tries=0;
  function go(){return new Promise(function(res,rej){var x=new XMLHttpRequest();x.open('GET',url);x.responseType='json';
    x.onprogress=function(e){if(onProgress&&e.lengthComputable)onProgress(e.loaded/e.total)};
    x.onload=function(){if(x.status>=200&&x.status<300&&x.response&&x.response.files)res(x.response.files);else rej(new Error(url+': HTTP '+x.status))};
    x.onerror=function(){rej(new Error(url+': network error'))};x.send()}).catch(function(e){if(++tries<5)return new Promise(function(w){setTimeout(w,800*tries)}).then(go);throw e})}
  return go().then(function(files){bundle=files;return files})}
function load(name,key){key=key||name;return cache[key]||(cache[key]=new Promise(function(res,rej){
  var j=bundle&&bundle[name];if(!j){rej(new Error('missing model '+name));return}
  loader.parse(JSON.stringify(j),'',res,function(e){rej(new Error(name+': '+(e&&e.message||e)))})}))}

/* Read any attribute (including quantized, normalized ints) as plain floats. */
function floatAttr(attr){
  var n=attr.count,s=attr.itemSize,out=new Float32Array(n*s),a=attr.array,scale=1;
  if(attr.normalized){if(a instanceof Int8Array)scale=1/127;else if(a instanceof Uint8Array)scale=1/255;else if(a instanceof Int16Array)scale=1/32767;else if(a instanceof Uint16Array)scale=1/65535}
  var inter=attr.isInterleavedBufferAttribute;
  for(var i=0;i<n;i++)for(var k=0;k<s;k++){var v=inter?(k===0?attr.getX(i):k===1?attr.getY(i):k===2?attr.getZ(i):attr.getW(i)):a[i*s+k];out[i*s+k]=attr.normalized?Math.max(-1,v*scale):v}
  return out}

/* Build a plain geometry: position, normal, uv, skinIndex, skinWeight, all Float32 (skinIndex as Uint16). */
function plainGeo(geo,matrix,boneMap,rigidBone){
  var g=new THREE.BufferGeometry(),n=geo.attributes.position.count;
  var pos=floatAttr(geo.attributes.position),nor=geo.attributes.normal?floatAttr(geo.attributes.normal):new Float32Array(n*3),uv=geo.attributes.uv?floatAttr(geo.attributes.uv):new Float32Array(n*2);
  var v=new THREE.Vector3(),nm=new THREE.Matrix3().getNormalMatrix(matrix);
  for(var i=0;i<n;i++){v.set(pos[i*3],pos[i*3+1],pos[i*3+2]).applyMatrix4(matrix);pos[i*3]=v.x;pos[i*3+1]=v.y;pos[i*3+2]=v.z;
    v.set(nor[i*3],nor[i*3+1],nor[i*3+2]).applyMatrix3(nm).normalize();nor[i*3]=v.x;nor[i*3+1]=v.y;nor[i*3+2]=v.z}
  var si=new Uint16Array(n*4),sw=new Float32Array(n*4);
  if(rigidBone!=null){for(var j=0;j<n;j++){si[j*4]=rigidBone;sw[j*4]=1}}
  else{var idx=floatAttr(geo.attributes.skinIndex),wt=floatAttr(geo.attributes.skinWeight);
    for(var k=0;k<n*4;k++){si[k]=boneMap[idx[k]|0];sw[k]=wt[k]}}
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));g.setAttribute('normal',new THREE.BufferAttribute(nor,3));g.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  g.setAttribute('skinIndex',new THREE.BufferAttribute(si,4));g.setAttribute('skinWeight',new THREE.BufferAttribute(sw,4));
  if(geo.index)g.setIndex(new THREE.BufferAttribute(new Uint32Array(geo.index.array),1));else{var ix=new Uint32Array(n);for(var q=0;q<n;q++)ix[q]=q;g.setIndex(new THREE.BufferAttribute(ix,1))}
  return g}

function findBone(bones,name){for(var i=0;i<bones.length;i++)if(bones[i].name===name)return i;return -1}

/* gltf: loaded character. opts.keep: names of rigid meshes to keep (others are dropped).
   opts.attach: [{gltf, bone:'handslotr'|'handslotl', rot:[x,y,z], pos:[x,y,z], scale}] extra weapon models.
   Returns {scene, mesh, glow, skeleton, bones, height}. */
function build(gltf,opts){
  opts=opts||{};var root=gltf.scene;root.updateMatrixWorld(true);
  var skinned=[],rigid=[];
  root.traverse(function(o){if(o.isSkinnedMesh)skinned.push(o);else if(o.isMesh)rigid.push(o)});
  var master=skinned.filter(function(s){return s.material.name!=='Glow'})[0]||skinned[0];
  var skel=master.skeleton,bones=skel.bones,Bm=master.bindMatrix,BmInv=new THREE.Matrix4().copy(Bm).invert();
  var mainGeos=[],glowGeos=[],map=master.material.map;
  skinned.forEach(function(s){
    /* part's inverse bind matrices may differ from the master's by a constant (quantization); find it from bone 0 */
    var sb=s.skeleton.bones,boneMap=sb.map(function(b){return bones.indexOf(b)});
    var j0=boneMap[0],Kinv=new THREE.Matrix4().copy(skel.boneInverses[j0]).invert().multiply(s.skeleton.boneInverses[0]);
    var M=new THREE.Matrix4().copy(BmInv).multiply(Kinv).multiply(s.bindMatrix);
    var g=plainGeo(s.geometry,M,boneMap,null);(s.material.name==='Glow'?glowGeos:mainGeos).push(g)});
  var keep=opts.keep||[];
  function rigidToSkin(mesh,boneIdx,extraWorld){
    var b=bones[boneIdx];var W=extraWorld||mesh.matrixWorld;
    var bw=new THREE.Matrix4().copy(b.matrixWorld).invert();var invBoneInv=new THREE.Matrix4().copy(skel.boneInverses[boneIdx]).invert();
    var M=new THREE.Matrix4().copy(BmInv).multiply(invBoneInv).multiply(bw).multiply(W);
    return plainGeo(mesh.geometry,M,null,boneIdx)}
  rigid.forEach(function(r){if(keep.indexOf(r.name)<0)return;var p=r.parent;while(p&&!p.isBone)p=p.parent;var bi=p?bones.indexOf(p):0;mainGeos.push(rigidToSkin(r,bi<0?0:bi))});
  (opts.attach||[]).forEach(function(a){var bi=findBone(bones,a.bone);var b=bones[bi];a.gltf.scene.updateMatrixWorld(true);
    var local=new THREE.Matrix4().compose(new THREE.Vector3().fromArray(a.pos||[0,0,0]),new THREE.Quaternion().setFromEuler(new THREE.Euler().fromArray(a.rot||[0,0,0])),new THREE.Vector3().setScalar(a.scale||1));
    a.gltf.scene.traverse(function(o){if(!o.isMesh)return;var W=new THREE.Matrix4().copy(b.matrixWorld).multiply(local).multiply(o.matrixWorld);mainGeos.push(rigidToSkin(o,bi,W))})});
  /* weapons kept as separate pieces on a hand bone (so they can be hidden, e.g. while thrown) */
  var held=[];(opts.separate||[]).forEach(function(a){var bi=findBone(bones,a.bone);var b=bones[bi];a.gltf.scene.updateMatrixWorld(true);
    var local=new THREE.Matrix4().compose(new THREE.Vector3().fromArray(a.pos||[0,0,0]),new THREE.Quaternion().setFromEuler(new THREE.Euler().fromArray(a.rot||[0,0,0])),new THREE.Vector3().setScalar(a.scale||1));
    a.gltf.scene.traverse(function(o){if(!o.isMesh)return;var g=new THREE.BufferGeometry(),src=o.geometry;
      ['position','normal','uv'].forEach(function(n){if(src.attributes[n])g.setAttribute(n,new THREE.BufferAttribute(floatAttr(src.attributes[n]),src.attributes[n].itemSize))});
      if(src.index)g.setIndex(new THREE.BufferAttribute(new Uint32Array(src.index.array),1));
      g.applyMatrix4(new THREE.Matrix4().copy(local).multiply(o.matrixWorld));
      var mp=o.material.map;if(mp){mp.encoding=THREE.sRGBEncoding;mp.needsUpdate=true}
      var m=new THREE.Mesh(g,new THREE.MeshLambertMaterial({map:mp}));m.name='held';m.frustumCulled=false;held.push({mesh:m,bone:b})})});
  var geo=THREE.BufferGeometryUtils.mergeBufferGeometries(mainGeos,false);
  var mat=new THREE.MeshLambertMaterial({map:map,skinning:true});if(map){map.encoding=THREE.sRGBEncoding;map.needsUpdate=true}
  var mesh=new THREE.SkinnedMesh(geo,mat);mesh.name='body';
  var glow=null;if(glowGeos.length){glow=new THREE.SkinnedMesh(THREE.BufferGeometryUtils.mergeBufferGeometries(glowGeos,false),new THREE.MeshBasicMaterial({color:opts.glowColor||0xffd84a,skinning:true}));glow.name='glow'}
  /* new scene: bones only (no old meshes), plus merged meshes bound to the same skeleton */
  skinned.concat(rigid).forEach(function(o){if(o.parent)o.parent.remove(o)});
  var rootBone=bones[0];while(rootBone.parent&&rootBone.parent.isBone)rootBone=rootBone.parent;
  var scene=new THREE.Group();scene.name='character';scene.add(rootBone.parent&&rootBone.parent!==root?rootBone.parent:rootBone);
  scene.add(mesh);mesh.bind(new THREE.Skeleton(bones,skel.boneInverses),Bm);
  if(glow){scene.add(glow);glow.bind(mesh.skeleton,Bm)}
  held.forEach(function(h){h.bone.add(h.mesh)});
  geo.computeBoundingBox();
  scene.traverse(function(o){o.frustumCulled=false});
  return{scene:scene,height:geo.boundingBox.max.y-geo.boundingBox.min.y}}

/* Copy a built template for one more character on screen. */
function instance(tpl){var s=THREE.SkeletonUtils.clone(tpl.scene);var body=null,glow=null,held=null;
  s.traverse(function(o){if(o.isSkinnedMesh){o.frustumCulled=false;if(o.name==='glow')glow=o;else body=o}else if(o.isMesh&&o.name==='held'){held=o}});
  body.material=body.material.clone();return{root:s,body:body,glow:glow,held:held,mat:body.material}}

/* Split a clip into upper body (spine and up) and lower body tracks, so a run and a shoot can play together. */
var UPPER=/^(spine|chest|upperarm|lowerarm|wrist|hand|head)/;
function splitClip(clip){
  var up=[],lo=[];clip.tracks.forEach(function(t){var bone=t.name.split('.')[0];(UPPER.test(bone)?up:lo).push(t)});
  return{upper:new THREE.AnimationClip(clip.name+'_upper',clip.duration,up),lower:new THREE.AnimationClip(clip.name+'_lower',clip.duration,lo)}}

window.CharKit={floatAttr:floatAttr,loadBundle:loadBundle,load:load,build:build,instance:instance,splitClip:splitClip};
})();
