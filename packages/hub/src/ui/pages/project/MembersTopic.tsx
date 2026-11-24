import { Link } from "react-router";
import { errorMessage, messages } from "../../messages.js";
import { Person } from "../../Person.js";
import { useProjectMembers } from "../../project-queries.js";
import { rightsSummary } from "../../projects.js";
import { useMe } from "../../session.js";

const text = messages.projects;

/** Who holds a right on the project, and which. */
export function MembersTopic({ projectId }: { projectId: number }) {
	const me = useMe();
	const members = useProjectMembers(projectId);
	const { team } = messages;

	return (
		<>
			<p className="pane-intro">{text.membersIntro}</p>
			{members.isPending ? <p className="muted">{messages.loading}</p> : null}
			{members.isError ? <p className="alert">{errorMessage(members.error)}</p> : null}
			{members.data ? (
				<div className="table-wrap">
					<table className="team">
						<thead>
							<tr>
								<th scope="col">{team.person}</th>
								<th scope="col">{team.role}</th>
								<th scope="col">{text.rightsHeading}</th>
							</tr>
						</thead>
						<tbody>
							{members.data.map((member) => (
								<tr key={member.id}>
									<td>
										<Person
											name={member.name}
											email={member.email}
											tags={member.id === me.user.id ? <span className="tag">{team.you}</span> : null}
										/>
									</td>
									<td>
										<span className={`role ${member.role}`}>{team.roles[member.role]}</span>
									</td>
									<td>{rightsSummary(member.rights, member.role)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{me.user.role === "admin" ? (
				<p className="hint">
					<Link to="/settings/team">{text.membersChange}</Link>
				</p>
			) : null}
		</>
	);
}
