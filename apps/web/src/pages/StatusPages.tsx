/** Simple full-content messages: page not found, no access, something went wrong. */
import { Link, isRouteErrorResponse, useRouteError } from 'react-router';
import { buttonVariants } from '../components/ui/button';
import { ApiError } from '../lib/api';

function Message({ title, text }: { title: string; text: string }) {
  return (
    <section className="mx-auto flex max-w-lg flex-col items-start gap-4 py-16">
      <h1 className="text-2xl font-bold">{title}</h1>
      <p className="text-muted">{text}</p>
      <Link to="/" className={buttonVariants({ variant: 'outline' })}>
        Go to my dashboard
      </Link>
    </section>
  );
}

export function NotFoundPage() {
  return (
    <Message
      title="Page not found"
      text="This page doesn’t exist, or you don’t have access to it."
    />
  );
}

export function NoAccess() {
  return (
    <Message
      title="You don’t have access to this page"
      text="If you think you should, please contact HR."
    />
  );
}

export function ErrorPage() {
  const error = useRouteError();
  const requestId = error instanceof ApiError ? error.requestId : undefined;
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <section className="mx-auto flex max-w-lg flex-col items-start gap-4 px-4 py-16">
      <h1 className="text-2xl font-bold">Something went wrong</h1>
      <p className="text-muted">
        Please reload the page. If it keeps happening, contact IT support.
      </p>
      {requestId ? <p className="text-sm text-muted">Reference: {requestId}</p> : null}
      <a href="/" className={buttonVariants({ variant: 'outline' })}>
        Reload
      </a>
    </section>
  );
}
