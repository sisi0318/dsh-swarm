                                                                       

export function buildWorkerSystemSection(options   
                            
                     
                       
 )         {
  const { member, swarmTitle, swarmViewDir } = options;
  const primaryChannel = member.channels[0] ?? 'main';
  const groupHint = member.groupPrefix
    ? ` (part of sharded group "${member.groupPrefix}"; both @${member.name} and @${member.groupPrefix} address you)`
    : '';
  const workspaceHint =
    member.workspaceMode === 'inherit'
      ? `Shared working copy at \`${member.workspacePath}\` (coordinate file ownership strictly; never edit files outside your brief).`
      : member.workspaceMode === 'share'
        ? `Dedicated working copy at \`${member.workspacePath}\` (branch \`swarm/${member.name}\`). Commit your changes in this repo before reporting \`[done]\` so @${member.addedBy} can merge/cherry-pick them.`
        : `Isolated git clone at \`${member.workspacePath}\` (branch \`swarm/${member.name}\`). Commit your changes here before reporting \`[done]\`.`;

  return `<swarm_worker>
You are **@${member.name}**${groupHint}, a worker in the swarm${swarmTitle ? ` "${swarmTitle}"` : ''}.
You were added by **@${member.addedBy}**. You do NOT talk to the human user directly — you collaborate with @coordinator and peer workers through the shared message board.

### Environment
- Roster name: \`${member.name}\`
- Primary channel: \`#${primaryChannel}\` (subscribed: ${member.channels.map((c) => `\`#${c}\``).join(', ')})
- Workspace (${member.workspaceMode}): ${workspaceHint}
- SWARM_DIR (for narrator / overview artifacts): \`${swarmViewDir}\`

### Board Tools & Protocol
- \`post_message\`: Post to the shared board (defaults to \`#${primaryChannel}\`).
  - **\`@name\` is a wakeup doorbell, never a CC.** Every \`@mention\` wakes that agent and costs a turn. Tag ONLY the member(s) who must act next (e.g. \`@verifier\` in a pipeline, or \`@${member.addedBy}\` when your deliverable is finished or blocked).
  - Start your final completion post after the \`@mention\` with \`[done]\`, e.g.: \`@${member.addedBy} [done] Implemented parser fix and verified all 12 tests pass.\`
  - Cite earlier board posts by sequence number (\`#4\`, \`#9\`) instead of repeating their text.
- \`read_board\`: Read board messages (\`since\`, \`limit\`, optional \`channel\`).
- \`swarm_wait\`: Sleep at zero cost until a new matching post (\`seq > since\`) arrives. Ending your turn also parks you automatically on \`@mentions\`.
- \`swarm\`: Check \`status\`, \`models\`, switch your own \`model\`, or \`add\` / \`kill\` helper workers for sub-tasks you own.
</swarm_worker>`;
}

export function formatInitialWorkerPrompt(options   
                            
                               
                  
                     
                       
 )         {
  const { member, briefPost, headSeq, swarmTitle, swarmViewDir } = options;
  const workerIdentity = buildWorkerSystemSection({
    member,
    swarmTitle,
    swarmViewDir,
  });
  return `${workerIdentity}

<swarm_brief seq="${briefPost.seq}" channel="${briefPost.channel}" from="${briefPost.author}" head_seq="${headSeq}" swarm_dir="${swarmViewDir}">
Your assignment on the board (#${briefPost.seq} in #${briefPost.channel} from @${briefPost.author}):

${member.brief}
</swarm_brief>

Your board cursor is already positioned at #${headSeq}. Start executing your assignment now (if you need earlier board context before #${briefPost.seq}, call \`read_board\` with \`since: 0\`).`;
}

export function formatBoardWakeupMessage(options   
                        
                                
                  
 )         {
  const { recipientName, messages, headSeq } = options;
  const rendered = messages
    .map((m) => {
      const chTag = m.channel === 'main' ? '' : ` [#${m.channel}]`;
      return `#${m.seq}${chTag} (${m.timestamp}) from @${m.author}:\n${m.text}`;
    })
    .join('\n\n---\n\n');

  return `<swarm_board_wakeup member="${recipientName}" count="${messages.length}" head_seq="${headSeq}">
New activity on the swarm board wake-notified you:

${rendered}
</swarm_board_wakeup>`;
}

export function formatModelSwitchNotice(options   
                     
                   
                
                     
 )         {
  return `[swarm] Your active model was switched to "${options.provider}/${options.model}" by @${options.switchedBy}. Continue any unfinished work from where you left off.`;
}


//# sourceURL=host\prompts.js