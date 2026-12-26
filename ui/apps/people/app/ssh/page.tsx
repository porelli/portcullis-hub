'use client';

import { DelegatedSSHPage } from '../../components/ssh-delegated/delegated-page';

/** /ssh/: SSH access (ssh_access holders and admins; the server still refuses the others). */
export default function SshPage() {
  return <DelegatedSSHPage />;
}
