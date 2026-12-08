
"use client";

import { useState } from "react";
import { submitEnquiry } from "@/app/actions/enquiry";

export default function Page() {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handleSubmit(formData: FormData) {
    setLoading(true);
    setMessage("");
    setError("");

    try {
      const result = await submitEnquiry({
        first_name: formData.get("first_name"),
        last_name: formData.get("last_name"),
        email: formData.get("email"),
        subject: formData.get("subject"),
        message: formData.get("message"),
      });

      if (result.success) {
        setMessage(
          result.message ?? "Your enquiry was submitted successfully."
        );

        (
          document.getElementById("contact-form") as HTMLFormElement
        )?.reset();
      } else {
        setError(
          result.error ?? "Something went wrong. Please try again."
        );
      }
    } catch (err) {
      console.error("Contact form error:", err);
      setError("Unable to submit your enquiry. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="max-w-2xl mx-auto p-8">
      <h1 className="text-3xl font-bold mb-6">Contact Us</h1>

      <p className="mb-6 text-gray-600">
        Have a question? Send us an enquiry using the form below.
      </p>

      <form
        id="contact-form"
        action={handleSubmit}
        className="space-y-4"
      >
        <input
          name="first_name"
          type="text"
          placeholder="First Name"
          required
          maxLength={100}
          className="w-full border rounded p-3"
        />

        <input
          name="last_name"
          type="text"
          placeholder="Last Name"
          required
          maxLength={100}
          className="w-full border rounded p-3"
        />

        <input
          name="email"
          type="email"
          placeholder="Email Address"
          required
          maxLength={254}
          className="w-full border rounded p-3"
        />

        <input
          name="subject"
          type="text"
          placeholder="Subject"
          required
          maxLength={150}
          className="w-full border rounded p-3"
        />

        <textarea
          name="message"
          placeholder="Your Message"
          required
          maxLength={5000}
          rows={5}
          className="w-full border rounded p-3"
        />

        <button
          type="submit"
          disabled={loading}
          className="bg-blue-600 text-white px-6 py-3 rounded disabled:opacity-50"
        >
          {loading ? "Submitting..." : "Submit Enquiry"}
        </button>

        {message && (
          <p className="text-green-600" role="status">
            {message}
          </p>
        )}

        {error && (
          <p className="text-red-600" role="alert">
            {error}
          </p>
        )}
      </form>
    </main>
  );
}
