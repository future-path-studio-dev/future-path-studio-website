# Visitor and Client User Guide – The Future Path Studio

**Status:** DRAFT for the integrated staging candidate (W6-U3, Utsab).
Replace the screenshot placeholders with screenshots from the approved staging or production release, using synthetic (non-customer) data only. Do not include passwords, tokens or real customer details.

## 1. What you can do on the website

The Future Path Studio website has a public area and a secure client portal.

- **Public:** Home, About, Services, Resources, FAQ and Contact, plus the consultation request form.
- **Client portal:** Dashboard, My Enquiries, My Consultations, Saved Resources and Profile & Settings.

You can browse the public pages without an account. You need an account to save resources and use the client portal.

## 2. Browse services and request a consultation

1. Open **Services** from the top navigation.
2. Use the search box or the category filters (Compliance & Quality, Training Systems & Resources, Capability & Advisory) to narrow the list.
3. Select **View Details** on a service to read who it is for, what is included, key benefits and the expected outcome.
4. Select **Request a Consultation** on a service page. The booking form opens at `/book-consultation` with that service already selected.
5. Complete the form:
   - **Service** – required; choose one of the listed services.
   - **First name** and **Last name** – required.
   - **Email address** – required; we use this to reply.
   - **Phone number** – optional.
   - **Preferred date** – required; Monday to Friday, from tomorrow up to 6 months ahead (Sydney time).
   - **What would you like to discuss?** – optional, up to 5000 characters.
6. Select **Request Consultation**.

**A request is not a confirmed booking.** After you submit, the confirmation explains that we will contact you to confirm a time. If a field is incorrect, the form shows the message under that field and moves focus to the first one that needs fixing.

> **Screenshot placeholder – booking form:** `/book-consultation` desktop and 390 px mobile, with synthetic fields filled in.
>
> **Screenshot placeholder – booking confirmation:** confirmation state after a real saved request on staging (not the "not available" state).

If online booking is temporarily unavailable, the form shows an honest "Your request has not been sent" message and the studio email address. Your entered values are kept so you can send them by email.

## 3. Browse resources and save one

1. Open **Resources** from the top navigation.
2. Filter by category or search by title, summary or category. The URL keeps your filter and search so you can share or reload the page.
3. Select **View Resource →** to open a resource detail page.
4. On a resource detail page, select **♡ Save**.
   - If you are not logged in, the page asks you to **Log in**; nothing is saved until you sign in.
   - If you are logged in, the button shows **Saving…** and then **♥ Saved**. The resource appears under **Saved Resources** in your portal.
   - Saving the same resource again shows that it is already saved.
5. To remove a saved resource, open **Client Portal → Saved Resources** and select **Remove** next to it. The list updates after the removal is confirmed.

To ask about a resource, use **Enquire About This Resource** on the resource page. You need to be signed in. If your enquiry is not sent, the dialog says so and gives the studio email address; it never shows a false "sent" message.

> **Screenshot placeholder – resource save:** resource detail page showing the Save control and saved confirmation.

## 4. Create an account, log in and recover a password

### Register

1. Select **Register** (or **Create account** on a resource page).
2. Enter your first name, last name, email address and a password of at least 8 characters, and accept the Terms.
3. Select **Register**. The page shows **Check your email**.
4. Open the confirmation link in the email. Your account is active only after the email is confirmed.

### Log in

1. Select **Login**.
2. Enter your email address and password and select **Login**.
3. When the message **Login successful.** appears, select **Continue** to open the client portal (`/client`).

If the email or password is wrong, the page shows **Incorrect email or password.** It does not say which one was wrong.

### Forgot or change password

1. On the login page select **Forgot password?** (or in the portal open **Profile & Settings → Change password**).
2. Enter your email address and select the reset button. The page shows **Check your email** whether or not the address has an account.
3. Open the link in the email and enter a new password.
4. When **Password updated** appears, log in with the new password. The old password no longer works.
5. A reset link can be used once. If it expires or has already been used, request a new link. Opening `/reset-password` directly without a link shows **Reset link required**.

> **Screenshot placeholder – login and register:** `/login` and `/register` with synthetic values.
>
> **Screenshot placeholder – email confirmation / reset:** "Check your email", "Login successful." and "Password updated" states.

## 5. Use the client portal

After logging in you land on your **Dashboard**. On desktop, use the sidebar on the left. On mobile, the menu appears as a two-column grid above the content.

- **Dashboard** – shows open enquiries, upcoming consultations and saved resources, plus your next consultation and latest enquiry.
- **My Enquiries** – enquiries you sent from the Contact page or a resource page, with their status (New, In progress, Resolved) and date sent.
- **My Consultations** – your consultation requests split into **Upcoming** (Pending, Confirmed) and **Past** (Completed, Cancelled). Each card shows the service, preferred date, your note and the status.
- **Saved Resources** – resources you saved, newest first. An unpublished or removed resource appears as a neutral "This resource is no longer available" entry with a **Remove** button and no link.
- **Profile & Settings** – edit your first name, last name and organisation (optional), then select **Save changes**. Success shows **Saved. Your details have been updated.** Your email address is read-only because it is the address you sign in with. Use **Change password** to update it by email.
- **Log out** – ends your session on this device. Use it on shared computers.

If account data cannot be loaded, the page says it is temporarily unavailable instead of showing empty lists. Refresh the page or try again shortly.

> **Screenshot placeholder – dashboard and portal pages:** Dashboard, My Enquiries, My Consultations, Saved Resources and Profile & Settings at desktop and 390 px mobile with synthetic records.
>
> **Screenshot placeholder – profile saved:** Profile & Settings after **Save changes** shows the **Saved.** confirmation.

## 6. Errors and getting help

| What you see | What it means | What to do |
|---|---|---|
| "Your request has not been sent" / "…not available yet" | The form could not save right now | Keep your details, try again later or email `hello@futurepathstudio.com` |
| "Incorrect email or password." | Login details did not match | Check the details or use **Forgot password?** |
| "Check your email" after registering | The account is waiting for email confirmation | Open the confirmation link in the email |
| "Reset link required" | No valid reset token in the URL | Request a new reset link from **Forgot password?** |
| "This resource is not available" / "no longer available" | The resource is unpublished or removed | Browse **Resources** for current resources |
| "Temporarily unavailable" in the portal | The account data could not be loaded | Refresh the page; if it continues, contact the studio |

**Support contact:** `hello@futurepathstudio.com` (confirm with the client before release).

## 7. Limitations (current release)

- A consultation request is a request, not a confirmed booking.
- Free resource download for guests is not available unless the client approves and supplies the asset; signed-in resource enquiries and saved resources are the current features.
- Legal pages (Privacy Policy and Terms) are drafts until the client approves them.
- The portal shows only the signed-in user's own records; administrators can see all records in the admin area.

## 8. Demonstration checklist (for training and UAT)

1. Visitor: browse Services → filter → open a service → Request a Consultation with that service preselected.
2. Submit an invalid date (weekend or past date) and confirm the inline error; then submit a valid request on staging and confirm the success state.
3. Register a synthetic client, confirm the email, log in and reach the Dashboard.
4. Client: save a published resource, reload and confirm it is still saved; save again and confirm the "already saved" message; remove it and confirm the list updates.
5. Client: edit Profile & Settings, confirm the Saved banner, reload and confirm the values persist; confirm email stays read-only.
6. Client: log out, open `/client` directly and confirm you are redirected to `/login`.
7. Guest: try to save a resource and confirm you get the login prompt, not a saved state.
8. Test **Forgot password** with a synthetic account and confirm the old password fails and the new password works.
