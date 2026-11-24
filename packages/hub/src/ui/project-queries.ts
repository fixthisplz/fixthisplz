import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Project } from "../shared/projects.js";
import type { ProjectMember } from "../shared/team.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** The projects the signed-in user holds any right on, by name, archived ones included. */
export function useProjects() {
	return useQuery({
		queryKey: queryKeys.projects,
		queryFn: () => api.get<{ projects: Project[] }>("/projects"),
		select: (answer) => answer.projects,
	});
}

/** One project, with the signed-in user's rights on it. */
export function useProject(id: number) {
	return useQuery({ queryKey: queryKeys.project(id), queryFn: () => api.get<Project>(`/projects/${id}`) });
}

/** A project's allowed origins; only for a user who can read its settings. */
export function useOrigins(id: number) {
	return useQuery({
		queryKey: queryKeys.origins(id),
		queryFn: () => api.get<{ origins: string[] }>(`/projects/${id}/origins`),
		select: (answer) => answer.origins,
	});
}

/** Who holds a right on a project, with those rights; only for a user who can read its settings. */
export function useProjectMembers(id: number) {
	return useQuery({
		queryKey: queryKeys.members(id),
		queryFn: () => api.get<{ members: ProjectMember[] }>(`/projects/${id}/members`),
		select: (answer) => answer.members,
	});
}

/** Stores a project the hub answered after a change, and has the projects list read again. */
export function useProjectSaved() {
	const client = useQueryClient();
	return (project: Project): void => {
		client.setQueryData(queryKeys.project(project.id), project);
		void client.invalidateQueries({ queryKey: queryKeys.projects, exact: true });
	};
}
