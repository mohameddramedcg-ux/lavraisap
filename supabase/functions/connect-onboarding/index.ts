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
      // Comptes Stripe « v2 » : configuration « recipient » (le vendeur reçoit des virements de la plateforme),
      // avec le tableau de bord Express. Stripe n'accepte plus l'ancienne création de comptes pour les nouvelles plateformes.
      const account = await stripe.v2.core.accounts.create({
        contact_email: user.email,
        dashboard: "express",
        identity: { country: "fr", entity_type: "individual" },
        configuration: {
          recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } },
        },
        defaults: {
          currency: "eur",
          locales: ["fr-FR"],
          responsibilities: { fees_collector: "application", losses_collector: "application" },
          profile: {
            product_description: "Vente de vêtements de seconde main sur LAVRAISAP",
            business_url: siteUrl().startsWith("https://") ? siteUrl() : undefined,
          },
        },
        metadata: { user_id: user.id },
      }, { idempotencyKey: `connect-v2-${user.id}` });
      accountId = account.id;
      check(await admin.from("profiles").update({ stripe_account_id: accountId }).eq("id", user.id));
    }
    const link = await stripe.v2.core.accountLinks.create({
      account: accountId,
      use_case: {
        type: "account_onboarding",
        account_onboarding: {
          refresh_url: `${siteUrl()}/#/compte?stripe=refresh`,
          return_url: `${siteUrl()}/#/compte?stripe=retour`,
        },
      },
    });
    return { url: link.url };
  }

  if (!profile.stripe_account_id) throw new HttpError(409, "Aucun compte de versement");

  if (action === "status") {
    const account = await stripe.v2.core.accounts.retrieve(profile.stripe_account_id, {
      include: ["configuration.recipient", "requirements"],
    });
    const transfers = account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? "inactive";
    const enabled = transfers === "active";
    if (enabled !== profile.payouts_enabled) {
      check(await admin.from("profiles").update({ payouts_enabled: enabled }).eq("id", user.id));
    }
    const entries = account.requirements?.entries ?? [];
    const missing = entries.filter((e) =>
      e.awaiting_action_from === "user" && ["currently_due", "past_due"].includes(e.minimum_deadline?.status ?? "")
    ).length;
    return {
      payouts_enabled: enabled,
      details_submitted: missing === 0,
      missing,
      pending_verification: entries.some((e) => e.awaiting_action_from === "stripe"),
      transfers,
    };
  }

  if (action === "dashboard") {
    try {
      const login = await stripe.accounts.createLoginLink(profile.stripe_account_id);
      return { url: login.url };
    } catch {
      const link = await stripe.v2.core.accountLinks.create({
        account: profile.stripe_account_id,
        use_case: { type: "account_dashboard", account_dashboard: { refresh_url: `${siteUrl()}/#/compte` } },
      });
      return { url: link.url };
    }
  }

  throw new HttpError(400, "Action inconnue");
}));
