import {useEffect,useState} from 'react';
import {fetchAvatarImage} from '../api/client';
export default function ProfileAvatar({avatar,token}){
 const [src,setSrc]=useState('');
 useEffect(()=>{
  if(!avatar)return;
  if(/^https:\/\//i.test(avatar)){setSrc(avatar);return;}
  let live=true,objectUrl='';const controller=new AbortController();
  fetchAvatarImage(avatar,token,controller.signal).then(url=>{objectUrl=url;if(live)setSrc(url);else URL.revokeObjectURL(url);}).catch(()=>{if(live)setSrc('');});
  return()=>{live=false;controller.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};
 },[avatar,token]);
 return src?<img className="profile-avatar" src={src} alt=""/>:null;
}
