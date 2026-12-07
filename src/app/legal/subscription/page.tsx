import type { Metadata } from "next";
import { CONTACT_EMAIL, OWNER_NAME, PRO } from "../_components/legal-meta";
import { A, Callout, H3, OL, P, PageTitle, Section, Strong, Table, Toc, Todo, UL } from "../_components/prose";

export const metadata: Metadata = { title: `${PRO} subscription terms` };

const SECTIONS = [
  { id: "status", title: "1. Not yet available" },
  { id: "what", title: "2. What Pro includes" },
  { id: "price", title: "3. Price, tax and payment" },
  { id: "renewal", title: "4. Renewal and price changes" },
  { id: "trials", title: "5. Free trials and complimentary Pro" },
  { id: "cancel", title: "6. Cancelling" },
  { id: "after", title: "7. What happens when Pro ends" },
  { id: "refunds", title: "8. Refunds and the Australian Consumer Law" },
  { id: "withdrawal", title: "9. EU and UK: 14-day right of withdrawal" },
  { id: "us", title: "10. United States: automatic renewal" },
  { id: "spotify", title: "11. If Spotify changes what we may offer" },
  { id: "contact", title: "12. Contact" },
];

export default function SubscriptionPage() {
  return (
    <>
      <PageTitle
        title={`${PRO} subscription terms`}
        intro={
          <p>
            These draft terms would apply, together with the <A href="/legal/terms">Terms of Service</A>, to anyone who buys {PRO}, the planned paid tier of AFTERIMAGE. They are published early so the approach is clear. They will be finalised, and you will be asked to accept them, before any payment is taken.
          </p>
        }
      />
      <Toc items={SECTIONS} />

      <Section id="status" title="1. Not yet available">
        <Callout title={`${PRO} cannot be bought today.`}>
          <p>
            There is no price, no checkout and no billing in AFTERIMAGE. Paid subscriptions depend on things that are not settled yet, in particular written confirmation that Spotify&rsquo;s developer terms allow a paid subscription for a service like AFTERIMAGE, and approval from Spotify for public access. Nothing on this page is an offer to sell.
          </p>
        </Callout>
        <P>
          The seller will be <Todo>{OWNER_NAME}</Todo> <Todo>[or a registered business, with ABN, if one is set up]</Todo>.
        </P>
      </Section>

      <Section id="what" title="2. What Pro includes">
        <P>The planned allowances are below. They are indicative and may change before launch; the allowances shown at checkout are the ones you buy.</P>
        <Table
          caption="Planned plan allowances"
          head={["Allowance", "Free", PRO]}
          rows={[
            ["Playlists generated per day", "15", "100"],
            ["Track replacements per day", "100", "1,000"],
            ["Saved playlists", "15", "500"],
            ["Playlists refreshed automatically", "2", "25"],
            ["Most frequent refresh", "Weekly", "Daily"],
            ["Versions kept per playlist", "15", "100"],
            ["Longest playlist", "4 hours", "10 hours"],
            ["Imports per day", "10", "100"],
          ]}
        />
        <P>Pro does not include music streaming. Listening happens in Spotify, under your own Spotify account and subscription.</P>
      </Section>

      <Section id="price" title="3. Price, tax and payment">
        <UL>
          <li>
            Price: <Todo>[to be decided]</Todo>, monthly or yearly. The price will be shown before you pay, in your currency where available, including any GST, VAT or sales tax that applies.
          </li>
          <li>Payment is taken by our payment provider (planned: Stripe) on its own secure checkout page. We never see or store your full card number.</li>
          <li>Your subscription starts when payment succeeds. You will receive a receipt and a confirmation of these terms by email from the payment provider.</li>
        </UL>
      </Section>

      <Section id="renewal" title="4. Renewal and price changes">
        <UL>
          <li>
            <Strong>Pro renews automatically</Strong> at the end of each monthly or yearly period, and the card on file is charged, until you cancel.
          </li>
          <li>For yearly plans, we will remind you before the renewal date, with the price and how to cancel.</li>
          <li>If we change the price, we will tell you at least 30 days before it applies to you. The new price applies from your next renewal after that notice. If you do not want to pay it, cancel before the renewal.</li>
          <li>If a payment fails, we and the payment provider will retry for a short period. If it still fails, your account moves to the Free plan.</li>
        </UL>
      </Section>

      <Section id="trials" title="5. Free trials and complimentary Pro">
        <UL>
          <li>If we offer a free trial, its length and the price after it will be shown before you start. We will remind you before a trial converts to a paid subscription, and you can cancel during the trial without being charged.</li>
          <li>During the preview the operator may give some users complimentary Pro. Complimentary Pro is free, can end at any time, and does not renew into a paid plan.</li>
        </UL>
      </Section>

      <Section id="cancel" title="6. Cancelling">
        <UL>
          <li>
            You can cancel at any time <Strong>online, in Account settings</Strong>, in as few steps as it took to subscribe. You do not need to contact us.
          </li>
          <li>Cancelling stops future renewals. You keep Pro until the end of the period you have paid for, and you will not be charged again.</li>
          <li>Deleting your AFTERIMAGE account cancels the subscription at once.</li>
        </UL>
      </Section>

      <Section id="after" title="7. What happens when Pro ends">
        <UL>
          <li>Your account returns to the Free allowances. Nothing on Spotify is deleted.</li>
          <li>Refresh schedules beyond the Free allowance are paused, not deleted. You choose which to keep running.</li>
          <li>Playlists and versions are kept, but when you next save a playlist, versions older than the Free limit may be removed.</li>
        </UL>
      </Section>

      <Section id="refunds" title="8. Refunds and the Australian Consumer Law">
        <P>
          <Strong>Our services come with guarantees that cannot be excluded under the Australian Consumer Law.</Strong> For major failures with the service, you are entitled to cancel your service contract with us and to a refund for the unused portion, or to compensation for its reduced value. You are also entitled to be compensated for any other reasonably foreseeable loss or damage. If the failure does not amount to a major failure, you are entitled to have problems with the service rectified in a reasonable time and, if this is not done, to cancel your contract and obtain a refund for the unused portion of the contract.
        </P>
        <P>Beyond those rights, and the EU and UK rights below:</P>
        <UL>
          <li>We do not usually refund part of a period when you cancel, because you keep Pro until the period ends.</li>
          <li>If we stop offering Pro, or close AFTERIMAGE, we will refund the unused part of any period you have paid for.</li>
          <li>If you were charged by mistake, or a charge was not authorised by you, contact us and we will fix it.</li>
          <li>
            To ask for a refund, email <Todo>{CONTACT_EMAIL}</Todo>. Refunds go back to the original payment method.
          </li>
        </UL>
      </Section>

      <Section id="withdrawal" title="9. EU and UK: 14-day right of withdrawal">
        <P>If you are a consumer in the European Union or the United Kingdom, you have the right to withdraw from your first Pro subscription within <Strong>14 days</Strong> of the day you subscribe, without giving a reason.</P>
        <UL>
          <li>At checkout we will ask whether you want Pro to start straight away, during the 14 days. If you ask for that and then withdraw, we will refund what you paid minus an amount in proportion to the days you had Pro. If you do not ask for that, Pro will start when the 14 days end.</li>
          <li>
            Where part of what you buy is digital content supplied immediately, checkout will ask for your express consent to immediate supply and your acknowledgement that you lose the right to withdraw for that content once supply has begun. We will confirm this in your receipt. <Todo>[Drafting option: offer a full refund within 14 days instead, which is simpler and avoids the waiver.]</Todo>
          </li>
          <li>Renewals do not start a new withdrawal period.</li>
          <li>We will refund within 14 days of receiving your withdrawal, using the original payment method.</li>
        </UL>
        <H3>How to withdraw</H3>
        <P>
          Use the withdrawal option in Account settings, or send a clear statement to <Todo>{CONTACT_EMAIL}</Todo>. You may use this model form, but you do not have to:
        </P>
        <div className="panel-inset p-4 font-mono text-xs leading-6 text-fg-muted">
          To {OWNER_NAME}, {CONTACT_EMAIL}: I hereby give notice that I withdraw from my contract for the supply of the following service: {PRO}. Subscribed on: [date]. Name: [your name]. AFTERIMAGE display name: [display name]. Date: [date].
        </div>
      </Section>

      <Section id="us" title="10. United States: automatic renewal">
        <P>Before you subscribe, checkout will state clearly that Pro renews automatically, how often and at what price, and how to cancel, and will ask for your agreement to automatic renewal. You can cancel online at any time (section 6).</P>
      </Section>

      <Section id="spotify" title="11. If Spotify changes what we may offer">
        <P>AFTERIMAGE depends on Spotify. If Spotify withdraws or restricts our access, or does not allow features Pro relies on, we may have to change or end Pro. If that reduces what you paid for, we will tell you and refund the unused part of your current period. AFTERIMAGE is not affiliated with or endorsed by Spotify, and Spotify has no responsibility for Pro.</P>
      </Section>

      <Section id="contact" title="12. Contact">
        <OL>
          <li>
            Billing questions and refunds: <Todo>{CONTACT_EMAIL}</Todo>.
          </li>
          <li>
            If you think a charge is wrong, please contact us before disputing it with your bank, so we can fix it quickly. Your rights to dispute a charge are not affected.
          </li>
        </OL>
      </Section>
    </>
  );
}
