"use client";
import { useState } from "react";

type Kind = "Enquiries" | "Consultations" | "Resources" | "Services";
type Entry = { id: number; title: string; detail: string; status: string };
const kinds: Kind[] = ["Enquiries", "Consultations", "Resources", "Services"];
const initial: Record<Kind, Entry[]> = {
 Enquiries: [{id: 1, title: "Sample compliance enquiry", detail: "Example organisation", status: "New"}],
 Consultations: [{id: 2, title: "Sample consultation", detail: "Date to be confirmed", status: "Pending"}],
 Resources: [{id: 3, title: "Sample training guide", detail: "Example resource", status: "Draft"}],
 Services: [{id: 4, title: "Sample RTO support", detail: "Example service", status: "Draft"}],
};
const statuses: Record<Kind, string[]> = { Enquiries: ["New", "In progress", "Closed"], Consultations: ["Pending", "Confirmed", "Cancelled"], Resources: ["Draft", "Published", "Archived"], Services: ["Draft", "Published", "Archived"] };
const field = "w-full rounded border border-border bg-surface p-2 focus-visible:outline-2 focus-visible:outline-brand-primary";
export default function AdminPreview() {
 const [kind, setKind] = useState<Kind>("Enquiries");
 const [data, setData] = useState(initial);
 const [query, setQuery] = useState("");
 const [filter, setFilter] = useState("All");
 const [editing, setEditing] = useState<number | null>(null);
 const [title, setTitle] = useState("");
 const [detail, setDetail] = useState("");
 const [notice, setNotice] = useState("");
 const rows = data[kind].filter(r => (filter === "All" || r.status === filter) && `${r.title} ${r.detail}`.toLowerCase().includes(query.toLowerCase()));
 function reset() { setEditing(null); setTitle(""); setDetail(""); }
 function changeStatus(id: number, status: string) { setData(old => ({...old, [kind]: old[kind].map(r => r.id === id ? {...r,status} : r)})); setNotice("Preview status updated."); }
 return <main className="fps-container space-y-6 py-10">
 <header><h1 className="text-3xl font-bold text-brand-primary">Admin dashboard</h1><p className="mt-2 rounded bg-alternate p-3">Frontend preview only. Fictional data; changes reset on reload. No live admin access or database connection.</p></header>
 <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{kinds.map(k => <button key={k} type="button" aria-pressed={kind===k} className={`fps-card text-left ${kind===k ? "ring-2 ring-brand-primary" : ""}`} onClick={() => {setKind(k);setQuery("");setFilter("All");setNotice("");reset();}}><span className="block text-sm">{k}</span><span className="text-2xl font-bold">{data[k].length}</span></button>)}</div>
 <section className="fps-card space-y-4"><h2 className="text-xl font-semibold">{kind} management</h2><div className="grid gap-3 sm:grid-cols-2"><label>Search<input className={field} value={query} onChange={e=>setQuery(e.target.value)} /></label><label>Status filter<select className={field} value={filter} onChange={e=>setFilter(e.target.value)}><option>All</option>{statuses[kind].map(s=><option key={s}>{s}</option>)}</select></label></div>
 <div className="overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">{kind} preview records</caption><thead><tr>{["Title","Details","Status","Actions"].map(h=><th scope="col" className="border-b border-border p-3" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.id} className="border-b border-border"><td className="p-3 font-medium">{r.title}</td><td className="p-3">{r.detail}</td><td className="p-3"><span className="mb-1 inline-block rounded bg-alternate px-2 py-1">{r.status}</span><select aria-label={`Status for ${r.title}`} className={field} value={r.status} onChange={e=>changeStatus(r.id,e.target.value)}>{statuses[kind].map(s=><option key={s}>{s}</option>)}</select></td><td className="p-3">{(kind==="Resources"||kind==="Services") ? <button className="fps-button-secondary" onClick={()=>{setEditing(r.id);setTitle(r.title);setDetail(r.detail);}}>Edit</button> : "Status only"}</td></tr>)}</tbody></table>{rows.length===0 && <p className="p-4">No matching records.</p>}</div></section>
 {(kind==="Resources"||kind==="Services") && <form className="fps-card space-y-4" onSubmit={e=>{e.preventDefault();if(!title.trim()||!detail.trim())return;setData(old=>({...old,[kind]:editing===null?[...old[kind],{id:Date.now(),title:title.trim(),detail:detail.trim(),status:"Draft"}]:old[kind].map(r=>r.id===editing?{...r,title:title.trim(),detail:detail.trim()}:r)}));reset();setNotice("Preview record saved.");}}><h2 className="text-xl font-semibold">{editing===null?"Add record":"Edit record"}</h2><label className="block">Title<input required maxLength={120} className={field} value={title} onChange={e=>setTitle(e.target.value)}/></label><label className="block">Description<textarea required maxLength={1000} className={field} value={detail} onChange={e=>setDetail(e.target.value)}/></label><div className="flex flex-wrap gap-2"><button className="fps-button-primary" type="submit">Save preview</button><button className="fps-button-secondary" type="button" onClick={reset}>Cancel</button></div></form>}
 <p role="status" className="text-sm text-brand-primary">{notice}</p></main>;
}
