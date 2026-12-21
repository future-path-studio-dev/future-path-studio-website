import type { Metadata } from "next";
import Link from "next/link";
export const metadata: Metadata = { title: "Privacy Policy | The Future Path Studio" };
export default function LegalPage() {
 return <main className="fps-container py-12"><article className="fps-card mx-auto max-w-3xl space-y-6 leading-relaxed"><h1 className="text-3xl font-bold text-brand-primary">Privacy Policy</h1><p className="rounded bg-alternate p-3">Draft for client review — not an approved policy.</p><section className="space-y-2"><h2 className="text-xl font-semibold">Information you provide</h2><p>Contact and registration forms may request your name, email address and other information you choose to provide.</p></section>
<section className="space-y-2"><h2 className="text-xl font-semibold">Purpose</h2><p>Information submitted through the website is intended to support enquiries, consultations and account services.</p></section>
<section className="space-y-2"><h2 className="text-xl font-semibold">Privacy questions</h2><p>Contact the studio to ask about access, correction or handling of personal information.</p></section><Link href="/contact" className="fps-link">Contact us</Link></article></main>;
}
