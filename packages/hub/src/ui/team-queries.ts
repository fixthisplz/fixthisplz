import { useQuery } from "@tanstack/react-query";
import type { Invitation, TeamUser } from "../shared/team.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** Everyone with an account (admin). */
export function useTeam() {
	return useQuery({
		queryKey: queryKeys.team,
		queryFn: () => api.get<{ users: TeamUser[] }>("/users"),
		select: (answer) => answer.users,
	});
}

/** The open invitations, expired ones included (admin). */
export function useInvitations() {
	return useQuery({
		queryKey: queryKeys.invitations,
		queryFn: () => api.get<{ invitations: Invitation[] }>("/invitations"),
		select: (answer) => answer.invitations,
	});
}
