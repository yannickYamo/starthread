# Where did those 30,458 homes come from?

_What we learned building StarThread with AI, and why we deleted one of its most convincing numbers._

The number looked precise enough to trust. We had picked France, run the simulation and received a tidy result. Under “homes at 5 Mbps” the screen said **30,458**. It even translated that into one in every 2,111 people.

Then we asked a question we should have asked earlier. Where, exactly, were those homes?

We couldn't point to a single one. The program had divided an aggregate traffic rate by five. The arithmetic worked. The label asked readers to picture thirty thousand individual connections that our model had never assigned.

That became our most useful way of working with AI on StarThread. Start with a sentence a reader might repeat. Walk backwards through the interface, the calculation and the inputs. If the evidence runs out before the sentence does, change the sentence or build the missing experiment.

## Start with a place

Mike Puchol’s [Modeling Starlink capacity](https://mikepuchol.com/modeling-starlink-capacity-843b2387f501) gave us the starting point. His 2022 article describes a simulator where you can change how satellites distribute beams across a country. It also identifies a particularly interesting limitation. People on the other side of a border compete for the same resources.

We wanted to see that effect. We also wanted someone standing in Berkeley to ask which spacecraft were overhead and understand why the model might keep one of them through the next decision.

Those questions require different maps. A person occupies a point. A population estimate belongs to an area. A satellite beam moves. Forcing all three into the same shape made it too easy to confuse what we knew about a place with what we were guessing about a network.

We gave the ground its own representation using H3. Each cell can carry population and a traffic estimate even when the constellation changes. The satellite calculation produces a fresh set of links. The allocator decides how much traffic can use each link. A separate rule picks a candidate for the selected location.

The distinction matters when a user zooms in. Drawing a country result over smaller town boundaries once made our map look more precise without giving us any new information. It also cost time to render. We kept the finer population view and drew service at the resolution we actually solved.

## One screenshot, two runs

The France screen also said that 5.8% of demand was met. Could that really be right when the sky was full of satellites?

We asked the AI coding assistant to reproduce the run from its inputs. The first replay was close, but one extra area got capacity. The screen had thrown away the milliseconds. Repeating the experiment at several instants within the displayed second produced both 105 and 106 areas. We now retain the timestamp to milliseconds and publish a specific replay instant. We can't recover the original fraction of a second from the screenshot.

![France simulation with and without competing traffic](../france.svg)

At 20:53:25.500 UTC on December 23, 2026, every one of the 2,429 selected French areas had an eligible satellite. With neighbouring demand enabled, the model satisfied 86 areas in full and 19 partly. The other 2,324 received nothing. Nationally, 152.3 Gbps out of 2.63 Tbps got through.

A reviewer asked us to locate those 86 areas. **All 86 were overseas.** Of the 2,281 mainland areas, 18 received partial allocations. None received their full request. The national total was reproducible down to the last decimal, and our first explanation still missed the most interesting fact. We added a geographic split to the replay and a test that reconciles each group with the total.

When we ran France alone, the same domestic demand and the same fleet produced 44.7% demand met. The competition setting also changes which satellites enter the relay graph. We can't assign the whole difference to foreign customers. We can say that drawing a boundary around France changed the answer dramatically.

There is a second reason to be cautious. We used October orbital elements in a December simulation. That makes this a repeatable software experiment. It would be a poor way to reconstruct a customer's evening in France.

## Let an experiment disagree with the story

We expected more local demand to change the handover count. For Paris, starting at 17:48:30 UTC on October 14, we ran 40 decisions twice. We kept the satellites, gateways and neighbouring traffic fixed. In the second run we tripled the requested traffic inside the selected H3 cell.

Both runs chose a different satellite six times. The fraction of requested traffic carried fell from 7.8% to 2.6%. In Phoenix it fell from 63.7% to 21.2%, again with six switches in both runs. For those two windows the scheduler assigned about the same amount of traffic even as requests tripled. A stable handover count tells you little about congestion.

That changed how we work with AI. We ask for an experiment that can contradict the proposed headline. Here the assistant could help implement the paired runs, but the useful question came from a reader who could see no change when they moved the demand control.

## Why one switch was worse than five

A small Arizona cell gave us a better test. In ten minutes the solver changed satellites 29 times. Every 15 seconds it started from scratch. Two equally useful satellites could trade places purely because a neighbouring area had used a little capacity first.

We gave each run a memory. The count fell to one. Then we looked at the actual sequence. Three gaps had broken the chain, and a satellite selected after a gap never counted as a direct switch. A test that only asked for fewer switches would have accepted that answer.

We taught the solver to check for a stable replacement when its ordinary choice was leaving. It still had to respect the same demand order and find enough beam and gateway capacity. The result was five switches with no sampled gaps. We kept all 40 assignments in the regression test. The missing intervals proved more informative than the headline.

## Give the assistant something it can fail

“Make it faster” was easy to ask. We needed a way to reject a faster answer that quietly changed the allocation.

Profiling pointed to the route search. Imagine a satellite trying to get traffic to a ground gateway. It tries a direct link, then searches for a path through other satellites. It fails. A moment later the next cell asks the same satellite to try again.

During a single greedy solve, the allocator only spends capacity. An exhausted path cannot gain room while we work through the remaining cells. Once a satellite has no route left, we can remember that fact until the end of this solve. At the next instant, the network changes and we start fresh.

We compared the demand, traffic and beam arrays for every area before and after the change. They matched byte for byte. In one paired run the solve phase fell from 4.27 seconds to 0.33 seconds. Building the links still took about four seconds. A claim that the whole app became thirteen times faster would have made the same mistake as the homes label.

## The baseline we couldn't beat

One test mattered more than getting a green build. Could the model identify places that Starlink had marked sold out in the US?

In an earlier study, we ranked areas by several model scores and compared them with archived availability records. The best model score reached 0.624 AUC, a measure of how well the ranking separates the two groups. Ranking areas by population alone scored **0.686**.

The comparison has limits. A waitlist reflects commercial policy as well as engineering constraints. A single allocation depends on who gets priority. Our assumption of one terminal per hundred residents ignores whether those residents have access to fibre. The study gave us a concrete target for the next experiment. Can a better demand estimate beat that simple ranking on held-out data?

## What we kept

The user supplied the questions, challenged the results and rejected visuals that looked convincing without obeying the simulation clock. The assistant traced calculations, wrote code, proposed tests and ran comparisons. We kept the parts of that collaboration that someone else can inspect.

- A surprising claim gets a [replay](../../scripts/france.ts).
- A choice about who gets a satellite gets a [written rule](../decisions/ADR-009-modeled-priority-rule.md).
- A performance claim gets a [paired measurement](../EVIDENCE.md).
- A result that loses to a simple baseline stays in the [README](../../README.md).

The best question we asked the assistant was “Where are those homes?” We still can't point to them. Now the interface tells you what we can point to instead.

---

[Run the experiment](../../README.md#run-locally) · [Inspect the output](../evidence/france-2026-12-23.json) · [Read the model](../MODEL.md)
