import { logout } from '@/core/actions/auth';
import { LookSwitch } from '@/interface/components/layout/LookSwitch';
import { StartTourButton } from '@/interface/components/onboarding/StartTourButton';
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
        actions={<StartTourButton />}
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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-4 py-3">
            <span className="text-sm text-ink-1">Accent colour</span>
            <LookSwitch />
          </div>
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
            Optional. Add a key to use your own provider account.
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
      <form action={logout} className="flex justify-end pt-6 md:hidden">
        <button type="submit" className="min-h-11 rounded-xl border border-line px-5 text-sm text-ink-1 hover:bg-ground-2">Log out</button>
      </form>
    </div>
  );
}
