import type { PointerPosition, PointerTool } from "@qqdraw/shared";
import type { Room } from "../../realtime/rooms.ts";
import type { AgentBoard } from "../staging.ts";

/**
 * Wires an orchestrator to a live room.
 *
 * The only place that knows an agent is a `Member` with a no-op socket. That is
 * deliberate: an agent is not a client, and giving it a socket would mean
 * inventing a connection that does not exist.
 */
export function roomBoard(room: Room): AgentBoard {
  // The tool a cursor wears for the whole turn, so a move does not have to
  // repeat it: `AgentBoard.move` is called dozens of times per agent.
  const tools = new Map<string, PointerTool>();

  return {
    seat({ id, userId, name, at, tool }) {
      const joinedAt = Date.now();
      if (tool) tools.set(id, tool);

      const pointer: PointerPosition = {
        x: at.x,
        y: at.y,
        ...(tool ? { tool } : {}),
      };

      room.addMember({
        socketId: id,
        userId,
        name,
        joinedAt,
        kind: "agent",
        presence: { pointer, button: "up", selectedElementIds: [] },
        send: () => {},
        close: () => {},
      });
      room.broadcast({
        t: "peer-joined",
        peer: { userId, name, joinedAt, kind: "agent" },
        socketId: id,
      });

      // A seat is also a first waypoint. `addMember` writes the snapshot for a
      // late joiner but tells nobody already here, so without this the room
      // learns that a peer arrived and nothing about where it is — and a
      // supervisor, which never travels, would stay invisible for the whole turn.
      // Peer first, then position, so no client holds a pointer from somebody it
      // has not been told about.
      room.moveCursor(id, pointer);
    },

    move(id, at) {
      const tool = tools.get(id);
      room.moveCursor(id, at ? { ...at, ...(tool ? { tool } : {}) } : null);
    },

    unseat(id) {
      tools.delete(id);
      const left = room.removeMember(id);
      if (!left) return;
      room.broadcast({
        t: "peer-left",
        userId: left.userId,
        socketId: left.socketId,
      });
    },

    add(elements, from) {
      const { accepted } = room.applyElements(elements);
      if (accepted.length === 0) return;
      // `agent` is what lets a client draw the batch in rather than paste it;
      // the id alone cannot say so, because guests choose their own ids.
      room.broadcast({ t: "elements", elements: accepted, from, agent: true });
    },

    addFiles(files, from) {
      // `registerFiles` drops a file that does not fit the board's ceiling and
      // returns what it kept. Refusing to broadcast an empty list matters: a
      // client sent an empty batch would re-read a file list that has not
      // changed. The room persists what it takes, and only then does the element
      // that points at it go out, so no client ever paints a box it cannot fill.
      const { accepted } = room.registerFiles(files);
      if (accepted.length === 0) return;
      room.broadcast({ t: "files", files: accepted, from });
    },

    publish(turn) {
      room.setAgentTurn(turn);
    },

    elements() {
      // Live, not a snapshot: an edit turn must see what the people in the room
      // have drawn since it was asked, not what was there when the room loaded.
      return room.elementList;
    },
  };
}
