-- PILOT-B3 (review of #703): the turn of the last AI sentence shown, so a request delivered again after a part of
-- its answer is told by its turn, not by the order of the messages.
ALTER TABLE conversation ADD COLUMN ai_shown_turn INTEGER;
