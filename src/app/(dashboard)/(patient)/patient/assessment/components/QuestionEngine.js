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
  getBackPrefill,
  isEngineForRegion,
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
    biodataConfirmed,
    setStep,
    editPrefill,
    setEditPrefill,
    currentStep,
  } = useAssessmentStore();

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [currentQuestion, setCurrentQuestion] = useState(null);
  const [selectedAnswer, setSelectedAnswer] = useState(null);
  const [isProcessing, setIsProcessing] = useState(false);
  // Set when an answer triggers an emergency termination (e.g. suspected septic arthritis).

  // One question is shown at a time; advancing swaps the card content in place.
  // Scroll back to the top so each question starts at the top of the viewport.
  useScrollToTop(currentQuestion?.id);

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
        const response = await fetch(`/rules/${regionName} Region.json`, { cache: 'no-store' });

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

        setIsLoading(false);
      } catch (error) {
        console.error('Error loading region rules:', error);
        setLoadError(error.message);
        setIsLoading(false);
      }
    };

    // Load fresh rules when there is no engine state, or when persisted
    // state belongs to a different region (e.g. wrist answers must never
    // surface under a low-back/lumbar summary).
    const biodataValid = biodataConfirmed && biodata?.fullName && biodata?.sex &&
      Number(biodata?.age) > 0 && biodata?.occupation && biodata?.education;
    if (!biodataValid) {
      setStep('biodata');
      setIsLoading(false);
      return;
    }
    if (!engineState || !isEngineForRegion(engineState, selectedRegion)) {
      loadRules();
    } else {
      let stateToUse = engineState;
      // Only undo the last answer when actually returning from summary
      // to the questions step. A just-completed state (step already
      // moving to summary) must not be reverted by this effect, or the
      // final answer appears not to advance.
      const returningFromSummary =
        engineState.isComplete && currentStep === 'questions';
      if (returningFromSummary) {
        stateToUse = previousQuestion(engineState);
        updateEngineState(stateToUse);
      }

      const question = getCurrentQuestion(stateToUse);
      setCurrentQuestion(question);
      if (returningFromSummary) {
        // Highlight the answer being returned to (neutral primary styling).
        setSelectedAnswer(getBackPrefill(question, engineState.answeredQuestions));
      }
      setIsLoading(false);
    }
  }, [selectedRegion, engineState, currentStep, storeInitEngine, updateEngineState, biodata, biodataConfirmed, setStep]);

  useEffect(() => {
    if (currentQuestion && editPrefill?.questionId === currentQuestion.id) {
      setSelectedAnswer(editPrefill.value);
      setEditPrefill(null);
    }
  }, [currentQuestion, editPrefill, setEditPrefill]);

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

      // Advance synchronously: a delayed timer could leave a clicked
      // answer (e.g. ankle Q12 No) highlighted without advancing if it
      // raced a re-render/effect.
      try {
        const newState = processAnswer(engineState, currentQuestion.id, answerValue);
        updateEngineState(newState);

        // Red flags are logged for clinician review only; no patient warning.
        // Terminated/diagnosed answers complete silently to summary.
        if (
          newState.isComplete &&
          ['terminated_by_answer', 'diagnosed_by_red_option'].includes(
            newState.completionReason
          )
        ) {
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
        console.error('Error processing answer:', error);
      } finally {
        setIsProcessing(false);
      }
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
      // Highlight the answer being returned to (neutral primary styling),
      // using the pre-undo log since prevState no longer contains it.
      setSelectedAnswer(getBackPrefill(prevQuestion, engineState.answeredQuestions));
    } catch (error) {
      console.error('Error going back:', error);
    }
  }, [isProcessing, engineState, updateEngineState]);

  /**
   * HANDLE SKIP - Skip current question
   */
  const handleSkip = useCallback(() => {
    if (isProcessing || !currentQuestion || !engineState || currentQuestion.required || currentQuestion.mandatory) {
      return;
    }

    setIsProcessing(true);

    try {
      const newState = processAnswer(engineState, currentQuestion.id, 'Skipped');
      updateEngineState(newState);

      const nextQuestion = getCurrentQuestion(newState);
      if (nextQuestion) {
        setCurrentQuestion(nextQuestion);
        setSelectedAnswer(null);
      } else {
        completeQuestions();
      }
    } catch (error) {
      console.error('Error skipping question:', error);
    } finally {
      setIsProcessing(false);
    }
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
        if (currentQuestion?.inputType === 'multiselect' || currentQuestion?.inputType === 'checkbox') {
          if (Array.isArray(selectedAnswer) && selectedAnswer.length > 0) {
            handleAnswerClick(selectedAnswer);
          } else {
            handleSkip();
          }
        } else if (selectedAnswer) {
          handleAnswerClick(selectedAnswer);
        } else {
          handleSkip();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (currentQuestion?.inputType === 'multiselect' || currentQuestion?.inputType === 'checkbox') {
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
          if (currentQuestion.inputType === 'multiselect' || currentQuestion.inputType === 'checkbox') {
            toggleMultiAnswer(targetVal);
          } else {
            handleAnswerClick(targetVal);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentQuestion, selectedAnswer, handleAnswerClick, handleBack, handleSkip, toggleMultiAnswer]);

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
        <Card className="border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/20">
          <CardContent className="p-6 text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-slate-500" />
            <h3 className="mt-4 font-bold text-slate-700 dark:text-slate-300">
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

  const answered = currentQuestion.answeredCount || 0;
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
        <div className="mb-4 flex items-center justify-center gap-4 text-sm">
          <span className="text-muted-foreground font-medium">
            Question {answered + 1}
          </span>
        </div>
      </div>

      {/* Question Card */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-6">
          {/* Question Text */}
          <h2 className="mb-2 text-lg leading-relaxed font-semibold">
            {currentQuestion.question}
          </h2>
          {currentQuestion.help && (
            <p className="text-muted-foreground mb-6 text-sm">{currentQuestion.help}</p>
          )}
          {!currentQuestion.help && <div className="mb-4" />}
          {(currentQuestion.required || currentQuestion.mandatory) && (
            <p className="text-muted-foreground mb-4 text-xs font-medium">This question is required.</p>
          )}
          {selectedRegion === 'wrist' && currentQuestion.id === 'wrist_region_q1' && (
            <img src="/images/wrist.png" alt="Diagram of the wrist and hand" className="mx-auto mb-6 max-h-56 w-auto rounded-xl bg-white object-contain p-2" />
          )}

          {/* Answer Options */}
          <div className="space-y-3">
            {currentQuestion.answers.length > 0 ? (
              currentQuestion.inputType === 'multiselect' || currentQuestion.inputType === 'checkbox' ? (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground font-medium mb-1">Select all that apply:</p>
                  {currentQuestion.answers.map((answer, index) => {
                    const isChecked = Array.isArray(selectedAnswer) && selectedAnswer.includes(answer.value);
                    return (
                      <button
                        key={index}
                        type="button"
                        onClick={() => toggleMultiAnswer(answer.value)}
                        disabled={isProcessing}
                        className={`w-full rounded-xl border-2 p-4 text-left transition-all flex items-center justify-between ${
                          isChecked
                            ? 'border-primary bg-primary/10 scale-[0.99]'
                            : 'border-slate-200 hover:border-primary/50 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800'
                        } ${isProcessing ? 'cursor-not-allowed opacity-50' : 'cursor-pointer active:scale-[0.99]'}`}
                      >
                        <span className="font-medium text-sm md:text-base">{answer.value}</span>
                        <div
                          className={`h-5 w-5 rounded-md border flex items-center justify-center transition-colors ${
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
                    className="h-12 w-full mt-4 font-bold"
                    onClick={() => handleAnswerClick(selectedAnswer)}
                    disabled={!Array.isArray(selectedAnswer) || selectedAnswer.length === 0 || isProcessing}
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
                  return (
                    <button
                      key={index}
                      type="button"
                      onClick={() => handleAnswerClick(answer.value)}
                      disabled={isProcessing}
                      className={`w-full rounded-xl border-2 p-4 text-left transition-all ${
                        selectedAnswer === answer.value
                          ? 'border-primary bg-primary/10 scale-[0.98]'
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
              disabled={isProcessing || currentQuestion?.mandatory || currentQuestion?.required}
              className={`text-muted-foreground hover:text-foreground h-10 rounded-xl px-4 ${
                currentQuestion?.mandatory || currentQuestion?.required ? 'opacity-30 cursor-not-allowed' : ''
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

    </div>
  );
}
