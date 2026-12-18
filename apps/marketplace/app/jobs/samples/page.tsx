import { JobBrowser } from '../../../components/job-browser';
import type { Metadata } from 'next';
export const metadata:Metadata={title:'Sample opportunities',robots:{index:false,follow:false}};
export default function Samples(){return <><div className="page-head"><p className="market-kicker">Explicitly synthetic</p><h1>Find work — sample preview.</h1><p>These examples are separate from current listings and never replace failed live results.</p></div><JobBrowser/></>}
