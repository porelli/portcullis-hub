import { OrgPage } from '../../components/org/org-page';

/** /org/: the old Org tab (people.html's #pd-panel-org), for everyone signed in. */
export default function OrgRoute() {
  return (
    <div data-panel="org">
      <OrgPage />
    </div>
  );
}
