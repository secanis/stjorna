import { Loading } from 'solid-js';
import { Router } from './router';
import { DialogHost } from './components/ui/ConfirmDialog';
import { i18nStore } from './i18n';

export default function App() {
    return (
        <Router>
            {(props) => (
                <>
                    <Loading
                        fallback={
                            <div class="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center" role="status" aria-live="polite">
                                <span class="text-gray-500 dark:text-gray-400">{i18nStore.t('common.loading')}</span>
                            </div>
                        }
                    >
                        {props.children}
                    </Loading>
                    <DialogHost />
                </>
            )}
        </Router>
    );
}
