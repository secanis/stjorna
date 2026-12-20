import { render } from '@solidjs/web';
import { createEffect, Show } from 'solid-js';
import { createRouter, defineRoutes, useNavigate } from '@solidjs/router';
import Settings from '~/pages/Settings';
import Catalog from '~/pages/Catalog';
import ApiLog from '~/components/ApiLog';
import { hasSavedUrl } from '~/lib/pb';
import './index.css';

function Redirect(props: { to: string }) {
  const navigate = useNavigate();
  createEffect(
    () => props.to,
    (to) => {
      navigate(to, { replace: true });
    }
  );
  return null;
}

function Gate() {
  return (
    <Show when={hasSavedUrl()()} fallback={<Redirect to="/settings" />}>
      <Catalog />
    </Show>
  );
}

const routes = defineRoutes([
  { path: '/settings', component: Settings },
  { path: '/', component: Gate },
  { path: '*', component: () => <Redirect to="/" /> },
]);

const Router = createRouter({ routes });

render(
  () => (
    <div class="min-h-full flex flex-col">
      <Router>
        {(props) => (
          <>
            {props.children}
            <ApiLog />
          </>
        )}
      </Router>
    </div>
  ),
  document.getElementById('root')!
);
