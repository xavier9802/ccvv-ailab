'use client';
import {useActionState,useEffect,useState} from 'react';
import {submitFixture} from './actions';
export default function FixtureAction(){
 const [state,action,pending]=useActionState(submitFixture,''),[ready,setReady]=useState(false);
 useEffect(()=>{setReady(true);if('serviceWorker' in navigator)void navigator.serviceWorker.register('/apps/notes/sw.js',{scope:'/apps/notes/'});},[]);
 return <main data-hydrated={ready?'yes':'no'}><form action={action}><input name="message"/><button id="fixture-submit" disabled={pending}>Submit</button></form><output id="fixture-result">{state}</output></main>;
}
