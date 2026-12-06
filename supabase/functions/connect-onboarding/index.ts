// Compte de versement du vendeur (Stripe Connect Express).
import { admin, check, requireUser } from "../_shared/db.ts";
import { handler, HttpError, siteUrl } from "../_shared/http.ts";
import { stripe } from "../_shared/stripe.ts";

Deno.serve(handler(async (req, body) => {
  const user = await requireUser(req);
  const profile = check(await admin.from("profiles").select("stripe_account_id, payouts_enabled").eq("id", user.id).single());
  const action = String(body.action ?? "start");

  if (action === "start") {
    let accountId = profile.stripe_account_id;
    if (!accountId) {
      const account = await stripe.accounts.create({
        type: "express",
        country: "FR",
        email: user.email,
        business_type: "individual",
        capabilities: { transfers: { requested: true } },
        business_profile: {
          mcc: "5931", // articles d'occasion
          product_description: "Vente de vêtements de seconde main sur LAVRAISAP",
          url: siteUrl().startsWith("https://") ? siteUrl() : undefined,
        },
        metadata: { user_id: user.id },
      }, { idempotencyKey: `connect-${user.id}` });
      accountId = account.id;
      check(await admin.from("profiles").update({ stripe_account_id: accountId }).eq("id", user.id));
    }
    const link = await stripe.accountLinks.create({
      account: accountId,
      type: "account_onboarding",
      refresh_url: `${siteUrl()}/#/compte?stripe=refresh`,
      return_url: `${siteUrl()}/#/compte?stripe=retour`,
    });
    return { url: link.url };
  }

  if (!profile.stripe_account_id) throw new HttpError(409, "Aucun compte de versement");

  if (action === "status") {
    const account = await stripe.accounts.retrieve(profile.stripe_account_id);
    const enabled = !!account.payouts_enabled && account.capabilities?.transfers === "active";
    if (enabled !== profile.payouts_enabled) {
      check(await admin.from("profiles").update({ payouts_enabled: enabled }).eq("id", user.id));
    }
    const req = account.requirements;
    return {
      payouts_enabled: enabled,
      details_submitted: account.details_submitted,
      missing: (req?.currently_due?.length ?? 0) + (req?.past_due?.length ?? 0),
      pending_verification: (req?.pending_verification?.length ?? 0) > 0,
      transfers: account.capabilities?.transfers ?? "inactive",
    };
  }

  if (action === "dashboard") {
    const link = await stripe.accounts.createLoginLink(profile.stripe_account_id);
    return { url: link.url };
  }

  throw new HttpError(400, "Action inconnue");
}));
