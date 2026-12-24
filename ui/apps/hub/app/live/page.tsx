import { LivePage } from '../../components/live/live-page';

/** /live/: what is happening now (the old #live tab), polled every 10 s while shown. */
export default function LiveRoute() {
  return (
    <div id="live-root">
      <LivePage />
    </div>
  );
}
