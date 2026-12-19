'use strict';

function buildLocalMongoUri(username,password,port=27018,database='inventory-store',replicaSet='digishop-rs'){
  if(typeof username!=='string'||!username||typeof password!=='string'||!password)throw new Error('Database credentials are unavailable.');
  if(!Number.isInteger(Number(port))||Number(port)<1||Number(port)>65535)throw new Error('Invalid local MongoDB port.');
  const uri=new URL(`mongodb://${encodeURIComponent(username)}:${encodeURIComponent(password)}@127.0.0.1:${Number(port)}/${encodeURIComponent(database)}`);
  uri.searchParams.set('replicaSet',replicaSet);
  uri.searchParams.set('authSource',database);
  return uri.toString();
}

function yamlScalar(text,key){
  const match=text.match(new RegExp(`^\\s*${key}\\s*:\\s*(.*?)\\s*$`,'m'));
  if(!match)return null;
  return match[1].replace(/^(['"])(.*)\1$/,'$2').trim();
}

function isDedicatedMongoConfig(text,expectedPort=27018){
  if(typeof text!=='string'||!text.trim())return false;
  return yamlScalar(text,'bindIp')==='127.0.0.1'&&
    Number(yamlScalar(text,'port'))===Number(expectedPort)&&
    yamlScalar(text,'replSetName')==='digishop-rs'&&
    yamlScalar(text,'authorization')==='enabled'&&
    Boolean(yamlScalar(text,'keyFile'))&&
    Boolean(yamlScalar(text,'dbPath'))&&
    Boolean(yamlScalar(text,'path'));
}

function isSameLoopbackOrigin(origin,host){
  if(typeof origin!=='string'||typeof host!=='string')return false;
  try{
    const parsed=new URL(origin);
    return parsed.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(parsed.hostname)&&parsed.host===host;
  }catch{return false;}
}

module.exports={buildLocalMongoUri,isDedicatedMongoConfig,isSameLoopbackOrigin};
