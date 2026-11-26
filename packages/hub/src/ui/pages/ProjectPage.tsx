import type { ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router";
import type { Project } from "../../shared/projects.js";
import { ApiError } from "../api.js";
import { ProjectDot } from "../ColorField.js";
import { errorMessage, messages } from "../messages.js";
import { useProject } from "../project-queries.js";
import { type ProjectTopic, projectPermissions, projectTopics } from "../projects.js";
import { Screen } from "../Screen.js";
import { SectionsLayout } from "../SectionsLayout.js";
import { useMe } from "../session.js";
import { AddressesTopic } from "./project/AddressesTopic.js";
import { GeneralTopic } from "./project/GeneralTopic.js";
import { MembersTopic } from "./project/MembersTopic.js";
import { TrackerTopic } from "./project/TrackerTopic.js";
import { WebhookDeliveries } from "./project/WebhookDeliveries.js";
import { WebhooksTopic } from "./project/WebhooksTopic.js";
import { WidgetTopic } from "./project/WidgetTopic.js";

const text = messages.projects;

/**
 * Spec §8: one project, its topics in a second sidebar (`/projects/:id/:topic`), as the caller's rights allow; a
 * webhook's delivery log is in its Notifications topic (`/projects/:id/notifications/:webhookId`). `/projects/:id`,
 * or a topic the caller may not see, leads to the first topic they can see.
 */
export function ProjectPage() {
	const params = useParams();
	const project = useProject(Number(params.id));

	// Keyed, so moving to another project starts its forms and messages afresh.
	if (project.data) {
		const webhookId = params.webhookId === undefined ? null : Number(params.webhookId);
		const topic = webhookId === null ? params.topic : "notifications";
		return <ProjectTopics key={project.data.id} project={project.data} topic={topic} webhookId={webhookId} />;
	}
	const refused = project.error instanceof ApiError && project.error.status < 500;
	return (
		<Screen title={text.title}>
			<BackLink />
			{project.isPending ? <p className="muted">{messages.loading}</p> : null}
			{project.isError ? <p className="alert">{refused ? text.notFound : errorMessage(project.error)}</p> : null}
		</Screen>
	);
}

function BackLink() {
	return (
		<p className="back">
			<Link to="/projects">← {text.back}</Link>
		</p>
	);
}

function ProjectTopics({
	project,
	topic,
	webhookId,
}: {
	project: Project;
	topic: string | undefined;
	webhookId: number | null;
}) {
	const me = useMe();
	const can = projectPermissions(project, me.user.role);
	const topics = projectTopics(can);
	const current = topics.find((visible) => visible === topic);
	if (!current) return <Navigate to={`/projects/${project.id}/${topics[0]}`} replace />;

	const panes: Record<ProjectTopic, () => ReactNode> = {
		general: () => <GeneralTopic project={project} can={can} />,
		widget: () =>
			project.key ? <WidgetTopic project={project} projectKey={project.key} canEdit={can.editSettings} /> : null,
		addresses: () => <AddressesTopic projectId={project.id} canEdit={can.editSettings} />,
		members: () => <MembersTopic projectId={project.id} />,
		notifications: () =>
			webhookId === null ? (
				<WebhooksTopic projectId={project.id} canEdit={can.editNotifications} />
			) : (
				<WebhookDeliveries projectId={project.id} webhookId={webhookId} canEdit={can.editNotifications} />
			),
		tracker: () => <TrackerTopic project={project} />,
	};
	const links = topics.map((visible) => ({ to: `/projects/${project.id}/${visible}`, label: text.topics[visible] }));

	return (
		<Screen
			title={project.name}
			heading={
				<>
					<ProjectDot color={project.color} />
					{project.name}
				</>
			}
			documentTitle={`${text.topics[current]} · ${project.name}`}
			className="screen flush"
		>
			<SectionsLayout label={text.topicsLabel} links={links}>
				<BackLink />
				<div className="pane-head">
					<h2>{text.topics[current]}</h2>
					{project.archivedAt ? <span className="tag">{text.archived}</span> : null}
				</div>
				{project.archivedAt ? <p className="warning">{text.archivedNotice}</p> : null}
				{panes[current]()}
			</SectionsLayout>
		</Screen>
	);
}
