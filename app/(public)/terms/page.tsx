import type { Metadata } from "next";
import Link from "next/link";
export const metadata: Metadata = { title: "Terms and Conditions | The Future Path Studio" };
export default function LegalPage() {
 return <main className="fps-container py-12"><article className="fps-card mx-auto max-w-3xl space-y-6 leading-relaxed"><h1 className="text-3xl font-bold text-brand-primary">Terms and Conditions</h1><p className="rounded bg-alternate p-3">Draft for client review — not an approved policy.</p><section className="space-y-2"><h2 className="text-xl font-semibold">Website information</h2><p>The website provides general information about training and consulting services.</p></section>
<section className="space-y-2"><h2 className="text-xl font-semibold">Service enquiries</h2><p>Submitting an enquiry does not itself confirm a booking or create a service agreement.</p></section>
<section className="space-y-2"><h2 className="text-xl font-semibold">Resources</h2><p>Confirm applicable usage permissions before reproducing or distributing resources.</p></section><Link href="/contact" className="fps-link">Contact us</Link></article></main>;
}
