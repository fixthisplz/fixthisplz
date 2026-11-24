import { Navigate, Outlet, useLocation } from "react-router";
import { errorMessage, messages } from "./messages.js";
import { guardTarget, useSessionQueries } from "./session.js";

/** The routing guard around every page: sends the visitor to setup, sign-in or the app, as `guardTarget()` decides. */
export function Gate() {
	const { pathname } = useLocation();
	const { setup, me } = useSessionQueries();

	if (setup.isError || me.isError) {
		return (
			<div className="gate" role="alert">
				<p>{errorMessage(setup.error ?? me.error)}</p>
				<button
					type="button"
					className="btn"
					onClick={() => {
						void setup.refetch();
						void me.refetch();
					}}
				>
					{messages.retry}
				</button>
			</div>
		);
	}
	if (setup.isPending || me.isPending) {
		return (
			<p className="gate muted" role="status">
				{messages.loading}
			</p>
		);
	}

	const target = guardTarget(pathname, { setupNeeded: setup.data.needed, signedIn: me.data !== null });
	return target ? <Navigate to={target} replace /> : <Outlet />;
}
