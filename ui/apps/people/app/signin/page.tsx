import { MySSHCard } from '../../components/ssh/ssh-card';
import { Placeholder } from '../placeholder';

export default function SignInPage() {
  return (
    <>
      <Placeholder title="Sign-in" />
      <div className="px-4 pb-4 md:px-6 md:pb-6">
        <MySSHCard />
      </div>
    </>
  );
}
