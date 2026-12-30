import { ApiKeyList } from '@/interface/components/settings/ApiKeyList';
import { PreferredProviderCard } from '@/interface/components/settings/PreferredProviderCard';
import { MotionSettingsCard } from '@/interface/components/settings/MotionSettingsCard';
import { VisioMemoryCard } from '@/interface/components/settings/VisioMemoryCard';
import { VISIO_ENABLED } from '@/core/config/feature-flags';
import { BillingPlanCard } from '@/interface/components/settings/BillingPlanCard';
import { ShieldCheck } from '@/interface/components/ui/icons';
import { getMyBillingSnapshot } from '@/core/actions/billing';
import { WorkspaceHeading } from '@/interface/components/layout/WorkspaceHeading';

export const metadata = {
  title: 'Settings',
  description: 'Manage your studio preferences and provider connections',
};

export default async function SettingsPage() {
  const billingRes = await getMyBillingSnapshot();
  const billing = billingRes.data || null;
  return (
    <div className="workspace-page workspace-settings">
      <WorkspaceHeading
        label="SETTINGS"
        title="Settings"
        description="Your plan, how the studio feels, and what Visio remembers."
      />
      <nav className="studio-steps" aria-label="Settings sections">
        {billing && (
          <a className="studio-step" href="#membership">
            Your plan
          </a>
        )}
        <a className="studio-step" href="#preferences">
          Preferences
        </a>
        {VISIO_ENABLED && (
          <a className="studio-step" href="#memory">
            Visio&apos;s memory
          </a>
        )}
        <a className="studio-step" href="#connections">
          Advanced
        </a>
      </nav>
      {billing && (
        <section id="membership" className="workspace-setting-group">
          <div className="workspace-setting-label">
            <h2>Your plan</h2>
            <p>What you can make, and how much you have left.</p>
          </div>
          <div className="workspace-setting-controls">
            <BillingPlanCard billing={billing} checkoutUrl={process.env.NEXT_PUBLIC_CHECKOUT_URL} />
          </div>
        </section>
      )}
      <section id="preferences" className="workspace-setting-group">
        <div className="workspace-setting-label">
          <h2>Preferences</h2>
          <p>Pick the AI engine (Auto works for almost everyone) and how much animation you see.</p>
        </div>
        <div className="workspace-setting-controls">
          <PreferredProviderCard />
          <MotionSettingsCard />
        </div>
      </section>
      {VISIO_ENABLED && (
        <section id="memory" className="workspace-setting-group">
          <div className="workspace-setting-label">
            <h2>Visio&apos;s memory</h2>
            <p>Cast, how to say names, and how new reels start. Change or remove anything here.</p>
          </div>
          <div className="workspace-setting-controls">
            <VisioMemoryCard />
          </div>
        </section>
      )}
      <section id="connections" className="workspace-setting-group">
        <div className="workspace-setting-label">
          <h2>Your own AI keys</h2>
          <p>
            Optional. Everything works without this: only add a key if you already pay for an AI
            provider and want to use your own account.
          </p>
          <div className="workspace-security-note">
            <ShieldCheck size={17} />
            <span>Your keys are encrypted before storage and scoped to your account.</span>
          </div>
        </div>
        <div className="workspace-setting-controls">
          <ApiKeyList />
        </div>
      </section>
    </div>
  );
}
