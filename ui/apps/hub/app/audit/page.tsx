import { AuditPage } from '../../components/audit/audit-page';

/** /audit/: the Hub's audit log (the old #audit tab), mounted where the old page had it. */
export default function AuditRoute() {
  return (
    <div id="tab-audit">
      <div id="audit-root">
        <AuditPage />
      </div>
    </div>
  );
}
