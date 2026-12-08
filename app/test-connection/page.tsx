import { getPublishedServices } from "@/lib/supabase/services";
import { getPublishedResources } from "@/lib/supabase/resources";

export default async function TestConnectionPage() {
  const services = await getPublishedServices();
  const resources = await getPublishedResources();

  return (
    <main style={{ padding: "30px" }}>
      <h1>Supabase Connection Test</h1>

      <h2>Services</h2>
      <p>{services.error ?? "Services query successful"}</p>
      <p>Published services: {services.data?.length ?? 0}</p>

      <h2>Resources</h2>
      <p>{resources.error ?? "Resources query successful"}</p>
      <p>Published resources: {resources.data?.length ?? 0}</p>
    </main>
  );
}