'use client';

import { useState, useEffect, useCallback } from 'react';
import useAssessmentStore from '@/store/assessmentStore';
import { useScrollToTop } from '@/hooks/useScrollToTop';
import { Card, CardContent, Button } from '@/components/ui';
import {
  Loader2,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  SkipForward,
  Check,
} from 'lucide-react';
import {
  initializeEngine,
  getCurrentQuestion,
  processAnswer,
  getAssessmentSummary,
  previousQuestion,
} from '@/lib/branching-assessment-engine';

/**
 * QUESTION ENGINE COMPONENT (V2 - Dynamic Branching)
 * ===================================================
 * Implements the dynamic branching question flow using JSON rules.
 *
 * KEY IMPROVEMENTS FROM V1:
 * 1. Questions are resolved dynamically - never preloaded/pre-rendered
 * 2. Ruled-out conditions skip ALL their questions immediately
 * 3. Branching logic: answers can jump to specific questions
 * 4. Real-time progress shows remaining questions (not total)
 * 5. Shows ruled-out conditions for transparency
 *
 * BEHAVIOR:
 * 1. Loads region-specific JSON rules on mount
 * 2. Initializes the branching assessment engine
 * 3. Presents ONE question at a time
 * 4. Click answer → processes → shows next valid question
 * 5. Skips questions for ruled-out conditions
 * 6. Moves to summary when all relevant questions answered
 *
 * TRACEABILITY:
 * All answers recorded with timestamps, effects, and condition context.
 */
export default function QuestionEngine() {
  const {
    selectedRegion,
    engineState,
    initializeEngine: storeInitEngine,
    updateEngineState,
    completeQuestions,
    biodata,
  } = useAssessmentStore();

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  // Set when an answer triggers an emergency termination (e.g. suspected septic arthritis).
  const [emergencyState, setEmergencyState] = useState(null);

  // One question is shown at a time; advancing swaps the card content in place.
  // Scroll back to the top so each question starts at the top of the viewport.
  useScrollToTop(currentQuestion?.id ?? emergencyState);

  /**
   * LOAD REGION RULES & INITIALIZE ENGINE
   */
  useEffect(() => {
    const loadRules = async () => {
      if (!selectedRegion) {
        setLoadError('No region selected');
        setIsLoading(false);
        return;
      }

      try {
        const regionName =
          selectedRegion.charAt(0).toUpperCase() + selectedRegion.slice(1);
        const response = await fetch(`/rules/${regionName} Region.json`);

        if (!response.ok) {
          throw new Error(`Rules not found for region: ${selectedRegion}`);
        }

        const rulesJson = await response.json();

        // Initialize the V2 branching engine, passing patient biodata so that
        // demographic gating (age/sex entry_criteria) is applied.
        const initialState = initializeEngine(rulesJson, biodata);
        storeInitEngine(initialState);

        // Get the first valid question
        const firstQuestion = getCurrentQuestion(initialState);
        setCurrentQuestion(firstQuestion);
        setSelectedAnswer(
          firstQuestion?.inputType === 'multiselect' ||
            firstQuestion?.inputType === 'checkbox'
            ? []
            : null
        );

        setIsLoading(false);
      } catch (error) {
        console.error('Error loading region rules:', error);
        setLoadError(error.message);
        setIsLoading(false);
      }
    };

    // Only load if we don't already have engine state
    if (!engineState) {
      loadRules();
    } else {
      let stateToUse = engineState;
      if (engineState.isComplete) {
        stateToUse = previousQuestion(engineState);
        updateEngineState(stateToUse);
      }

      const question = getCurrentQuestion(stateToUse);
      setCurrentQuestion(question);
      setSelectedAnswer(
        question?.inputType === 'multiselect' || question?.inputType === 'checkbox'
          ? []
          : null
      );
      setIsLoading(false);
    }
  }, [selectedRegion, engineState, storeInitEngine, updateEngineState]);

  /**
   * HANDLE ANSWER CLICK - SEAMLESS FLOW WITH BRANCHING
   */
  const handleAnswerClick = useCallback(
    (answerValue) => {
      if (isProcessing || !currentQuestion || !engineState) {
        return;
      }

      setSelectedAnswer(answerValue);
      setIsProcessing(true);

      // Small delay for visual feedback
      setTimeout(() => {
        try {
          // Process through branching engine
          const newState = processAnswer(engineState, currentQuestion.id, answerValue);

          // Update store
          updateEngineState(newState);

          // Emergency termination: an answer set terminateAssessment (e.g. suspected
          // septic arthritis). Surface the dedicated emergency warning screen first
          // without immediately unmounting via completeQuestions(); the user can
          // explicitly proceed from that screen to submit the urgent case.
          if (
            newState.isComplete &&
            newState.completionReason === 'terminated_by_answer'
          ) {
            const flag = newState.redFlags[newState.redFlags.length - 1];
            setEmergencyState({
              message:
                flag?.redFlagText ||
                'Urgent clinical signs were reported during screening. Seek prompt medical evaluation.',
            });
            return;
          }

          // Red-option diagnosis: a red final-step answer confirmed a condition.
          // Complete to summary so the temporary diagnosis can be displayed.
          if (
            newState.isComplete &&
            newState.completionReason === 'diagnosed_by_red_option'
          ) {
            completeQuestions();
            return;
          }

          // Get next valid question (with branching logic)
          const nextQuestion = getCurrentQuestion(newState);

          if (nextQuestion) {
            setCurrentQuestion(nextQuestion);
            setSelectedAnswer(
              nextQuestion.inputType === 'multiselect' ||
                nextQuestion.inputType === 'checkbox'
                ? []
                : null
            );
          } else {
            // No more questions - complete assessment
            completeQuestions();
          }
        } catch (error) {
          console.error('Error processing answer:', error);
        } finally {
          setIsProcessing(false);
        }
      }, 150);
    },
    [isProcessing, currentQuestion, engineState, updateEngineState, completeQuestions]
  );

  /**
   * TOGGLE MULTI-SELECT ANSWER
   */
  const toggleMultiAnswer = useCallback((value) => {
    setSelectedAnswer((prev) => {
      const arr = Array.isArray(prev) ? prev : [];
      if (arr.includes(value)) {
        return arr.filter((v) => v !== value);
      } else {
        return [...arr, value];
      }
    });
  }, []);

  /**
   * HANDLE BACK - Undo last answer
   */
  const handleBack = useCallback(() => {
    if (
      isProcessing ||
      !engineState ||
      (engineState.answeredQuestions?.length || 0) === 0
    ) {
      return;
    }

    try {
      const prevState = previousQuestion(engineState);
      updateEngineState(prevState);

      const prevQuestion = getCurrentQuestion(prevState);
      setCurrentQuestion(prevQuestion);
      setSelectedAnswer(
        prevQuestion?.inputType === 'multiselect' ||
          prevQuestion?.inputType === 'checkbox'
          ? []
          : null
      );
    } catch (error) {
      console.error('Error going back:', error);
    }
  }, [isProcessing, engineState, updateEngineState]);

  /**
   * HANDLE SKIP - Skip current optional question (blocked on mandatory/safety questions)
   */
  const handleSkip = useCallback(() => {
    if (isProcessing || !currentQuestion || !engineState || currentQuestion.mandatory) {
      return;
    }

    setIsProcessing(true);

    setTimeout(() => {
      try {
        const newState = processAnswer(engineState, currentQuestion.id, 'Skipped');
        updateEngineState(newState);

        if (newState.isComplete) {
          completeQuestions();
          return;
        }

        const nextQuestion = getCurrentQuestion(newState);

        if (nextQuestion) {
          setCurrentQuestion(nextQuestion);
          setSelectedAnswer(
            nextQuestion.inputType === 'multiselect' ||
              nextQuestion.inputType === 'checkbox'
              ? []
              : null
          );
        } else {
          completeQuestions();
        }
      } catch (error) {
        console.error('Error skipping question:', error);
      } finally {
        setIsProcessing(false);
      }
    }, 150);
  }, [isProcessing, currentQuestion, engineState, updateEngineState, completeQuestions]);

  /**
   * KEYBOARD NAVIGATION (ArrowLeft, ArrowRight, Enter, 1-9)
   */
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Ignore keyboard shortcuts if focus is inside an input/textarea
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) {
        if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          if (selectedAnswer && String(selectedAnswer).trim().length > 0) {
            handleAnswerClick(selectedAnswer);
          }
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleBack();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (
          currentQuestion?.inputType === 'multiselect' ||
          currentQuestion?.inputType === 'checkbox'
        ) {
          if (Array.isArray(selectedAnswer) && selectedAnswer.length > 0) {
            handleAnswerClick(selectedAnswer);
          } else if (!currentQuestion?.mandatory) {
            handleSkip();
          }
        } else if (selectedAnswer) {
          handleAnswerClick(selectedAnswer);
        } else if (!currentQuestion?.mandatory) {
          handleSkip();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (
          currentQuestion?.inputType === 'multiselect' ||
          currentQuestion?.inputType === 'checkbox'
        ) {
          if (Array.isArray(selectedAnswer) && selectedAnswer.length > 0) {
            handleAnswerClick(selectedAnswer);
          }
        } else if (selectedAnswer) {
          handleAnswerClick(selectedAnswer);
        }
      } else if (e.key >= '1' && e.key <= '9') {
        const index = parseInt(e.key, 10) - 1;
        if (currentQuestion?.answers && currentQuestion.answers[index]) {
          e.preventDefault();
          const targetVal = currentQuestion.answers[index].value;
          if (
            currentQuestion.inputType === 'multiselect' ||
            currentQuestion.inputType === 'checkbox'
          ) {
            toggleMultiAnswer(targetVal);
          } else {
            handleAnswerClick(targetVal);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    currentQuestion,
    selectedAnswer,
    handleAnswerClick,
    handleBack,
    handleSkip,
    toggleMultiAnswer,
  ]);

  // Emergency state — takes precedence over everything else.
  if (emergencyState) {
    return (
      <div className="mx-auto flex min-h-[400px] max-w-2xl items-center justify-center">
        <Card className="w-full border-2 border-red-300 bg-red-50 dark:border-red-800 dark:bg-red-950/30">
          <CardContent className="p-8 text-center">
            <AlertTriangle className="mx-auto h-14 w-14 text-red-600 dark:text-red-400" />
            <h2 className="mt-4 text-2xl font-black text-red-700 dark:text-red-300">
              Urgent: Seek Medical Care Now
            </h2>
            <p className="mt-3 text-base leading-relaxed font-medium text-red-800 dark:text-red-200">
              {emergencyState.message}
            </p>
            <p className="text-muted-foreground mt-6 text-sm">
              Your responses have been recorded and flagged as urgent for clinical review.
              Do not wait — contact emergency services or go to the nearest emergency
              department.
            </p>
            <div className="mt-6 flex justify-center">
              <Button
                variant="destructive"
                size="lg"
                onClick={completeQuestions}
                className="font-bold"
              >
                Continue &amp; Submit Urgent Case
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Loading state
  if (isLoading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <Loader2 className="text-primary mx-auto h-10 w-10 animate-spin" />
          <p className="text-muted-foreground mt-4 text-sm font-medium">
            Loading assessment questions...
          </p>
        </div>
      </div>
    );
  }

  // Error state
  if (loadError) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Card className="border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-900/20">
          <CardContent className="p-6 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-500" />
            <h3 className="mt-4 font-bold text-red-700 dark:text-red-400">
              Unable to Load Assessment
            </h3>
            <p className="text-muted-foreground mt-2 text-sm">{loadError}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // No question available
  if (!currentQuestion) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <CheckCircle2 className="text-primary mx-auto h-10 w-10" />
          <p className="text-muted-foreground mt-4 text-sm font-medium">
            Assessment questions complete. Proceeding to review...
          </p>
        </div>
      </div>
    );
  }

  // Calculate progress across answered + skipped steps so Question N always advances cleanly
  const answered = currentQuestion.answeredCount || 0;
  const skippedInRun = Math.max(
    0,
    (engineState?.answeredQuestions?.length || 0) - answered
  );
  const stepsCompleted = answered + skippedInRun;
  const remaining = currentQuestion.remainingEstimate || 0;
  const estimated = stepsCompleted + remaining;
  const progress = estimated > 0 ? Math.round((stepsCompleted / estimated) * 100) : 0;
  const ruledOutCount = currentQuestion.ruledOutCount || 0;
  const skippedCount = currentQuestion.skippedCount || 0;

  // Get ruled out conditions for display
  const ruledOutConditions = engineState?.ruledOutConditions
    ? Array.from(engineState.ruledOutConditions)
    : [];

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Assessment Progress Header */}
      <div className="text-center">
        <h1 className="mb-2 text-xl font-bold text-slate-900 dark:text-white">
          Assessment Progress
        </h1>
        <div className="mb-4 flex flex-wrap items-center justify-center gap-3 text-sm">
          <span className="text-muted-foreground font-medium">
            Question {stepsCompleted + 1}
            {skippedInRun > 0 && ` (${answered} answered, ${skippedInRun} skipped)`}
          </span>
          <span className="text-muted-foreground/30">•</span>
          <div className="h-2 max-w-[200px] min-w-[120px] flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="bg-primary h-full transition-all duration-500 ease-out"
              style={{ width: `${Math.min(progress, 100)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Question Card */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-6">
          {currentQuestion.mandatory && (
            <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-900 dark:bg-amber-950/60 dark:text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              Required Safety Question
            </div>
          )}

          {/* Question Text */}
          <h2 className="mb-6 text-lg leading-relaxed font-semibold">
            {currentQuestion.question}
          </h2>

          {/* Answer Options */}
          <div className="space-y-3">
            {currentQuestion.answers.length > 0 ? (
              currentQuestion.inputType === 'multiselect' ||
              currentQuestion.inputType === 'checkbox' ? (
                <div className="space-y-3">
                  <p className="text-muted-foreground mb-1 text-xs font-medium">
                    Select all that apply:
                  </p>
                  {currentQuestion.answers.map((answer, index) => {
                    const isChecked =
                      Array.isArray(selectedAnswer) &&
                      selectedAnswer.includes(answer.value);
                    const answerEffects = answer.effects || {};
                    const optionColor = answerEffects.optionColor || null;
                    return (
                      <button
                        key={index}
                        type="button"
                        onClick={() => toggleMultiAnswer(answer.value)}
                        disabled={isProcessing}
                        className={`flex w-full items-center justify-between rounded-xl border-2 p-4 text-left transition-all ${
                          isChecked
                            ? 'border-primary bg-primary/10 scale-[0.99]'
                            : optionColor === 'red'
                              ? 'border-red-200 bg-red-50 hover:border-red-400 dark:border-red-800 dark:bg-red-950/20 dark:hover:border-red-600'
                              : 'hover:border-primary/50 border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                        } ${isProcessing ? 'cursor-not-allowed opacity-50' : 'cursor-pointer active:scale-[0.99]'}`}
                      >
                        <span className="text-sm font-medium md:text-base">
                          {answer.value}
                        </span>
                        <div
                          className={`flex h-5 w-5 items-center justify-center rounded-md border transition-colors ${
                            isChecked
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isChecked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                  <Button
                    size="lg"
                    className="mt-4 h-12 w-full font-bold"
                    onClick={() => handleAnswerClick(selectedAnswer)}
                    disabled={
                      !Array.isArray(selectedAnswer) ||
                      selectedAnswer.length === 0 ||
                      isProcessing
                    }
                  >
                    {isProcessing ? (
                      <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                    ) : (
                      <>
                        Continue
                        <ChevronRight className="ml-2 h-5 w-5" />
                      </>
                    )}
                  </Button>
                </div>
              ) : (
                currentQuestion.answers.map((answer, index) => {
                  const answerEffects = answer.effects || {};
                  const optionColor = answerEffects.optionColor || null;
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => handleAnswerClick(answer.value)}
                      disabled={isProcessing}
                      className={`w-full rounded-xl border-2 p-4 text-left transition-all ${
                        selectedAnswer === answer.value
                          ? 'border-primary bg-primary/10 scale-[0.98]'
                          : optionColor === 'red'
                            ? 'border-red-200 bg-red-50 hover:border-red-400 dark:border-red-800 dark:bg-red-950/20 dark:hover:border-red-600'
                            : optionColor === 'black'
                              ? 'border-slate-300 bg-slate-50 hover:border-slate-500 dark:border-slate-600 dark:bg-slate-800 dark:hover:border-slate-400'
                              : 'hover:border-primary/50 dark:hover:border-primary/50 border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                      } ${isProcessing ? 'cursor-not-allowed opacity-50' : 'cursor-pointer active:scale-[0.98]'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{answer.value}</span>
                        {selectedAnswer === answer.value && (
                          <CheckCircle2 className="text-primary h-5 w-5" />
                        )}
                      </div>
                    </button>
                  );
                })
              )
            ) : (
              /* Open-ended Question: Show Text Area */
              <div className="space-y-4">
                <textarea
                  className="ring-primary/20 min-h-[120px] w-full rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium transition-all outline-none focus:ring-2 dark:border-slate-800 dark:bg-slate-900"
                  placeholder="Please describe here..."
                  value={selectedAnswer || ''}
                  onChange={(e) => setSelectedAnswer(e.target.value)}
                  disabled={isProcessing}
                />
                <Button
                  size="lg"
                  className="h-14 w-full text-lg font-bold"
                  onClick={() => handleAnswerClick(selectedAnswer)}
                  disabled={
                    !selectedAnswer || selectedAnswer.trim().length === 0 || isProcessing
                  }
                >
                  {isProcessing ? (
                    <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                  ) : (
                    <>
                      Continue
                      <ChevronRight className="ml-2 h-5 w-5" />
                    </>
                  )}
                </Button>
              </div>
            )}
          </div>

          {/* Navigation Controls */}
          <div className="mt-8 flex items-center justify-between border-t border-slate-100 pt-6 dark:border-slate-800">
            <Button
              variant="outline"
              onClick={handleBack}
              disabled={
                isProcessing ||
                !engineState ||
                (engineState.answeredQuestions?.length || 0) === 0
              }
              className="h-10 rounded-xl px-4"
            >
              Previous Question
            </Button>

            <Button
              variant="ghost"
              onClick={handleSkip}
              disabled={isProcessing || Boolean(currentQuestion?.mandatory)}
              title={
                currentQuestion?.mandatory
                  ? 'Required safety questions cannot be skipped'
                  : 'Skip optional question'
              }
              className={`text-muted-foreground hover:text-foreground h-10 rounded-xl px-4 ${
                currentQuestion?.mandatory ? 'cursor-not-allowed opacity-30' : ''
              }`}
            >
              <SkipForward className="mr-2 h-4 w-4" />
              Skip
            </Button>

            <p className="text-muted-foreground text-[10px] font-bold tracking-widest uppercase">
              Secure Assessment System
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Urgent Safety Notice */}
      {engineState?.redFlags?.length > 0 && (
        <Card className="border-2 border-red-300 bg-red-50/80 dark:border-red-900 dark:bg-red-950/30">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
              <div className="text-sm">
                <p className="font-bold text-red-900 dark:text-red-200">
                  Urgent Warning Sign Detected — Seek Prompt Medical Care
                </p>
                <p className="mt-1 text-xs leading-relaxed text-red-800 dark:text-red-300">
                  If you have had a recent fall or trauma, cannot bear weight, or have
                  severe pain, fever, deformity, or progressive weakness, seek urgent
                  medical or emergency evaluation right away — do not wait for routine
                  follow-up.
                </p>
                <ul className="mt-2 space-y-1 text-xs font-semibold text-red-900 dark:text-red-200">
                  {engineState.redFlags.map((rf, idx) => (
                    <li key={idx}>• {rf.redFlagText || rf.question}</li>
                  ))}
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
