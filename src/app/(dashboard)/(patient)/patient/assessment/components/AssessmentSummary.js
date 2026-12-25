'use client';

import { useState } from 'react';
import useAssessmentStore from '@/store/assessmentStore';
import { Card, CardContent } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  Loader2,
  ClipboardList,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Send,
  User,
  ArrowLeft,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  getAssessmentSummary,
  completeAssessment,
  prepareForAiAnalysis,
} from '@/lib/branching-assessment-engine';

/**
 * ASSESSMENT SUMMARY COMPONENT
 * =============================
 * Displays a full summary of all answered questions before AI analysis.
 *
 * TASK 4 IMPLEMENTATION:
 * - Shows all questions answered
 * - Displays patient responses
 * - Allows patient to review
 * - Requires confirmation before submission
 * - No diagnosis shown before patient confirmation
 *
 * TRACEABILITY:
 * This component generates the assessment trace that will be stored
 * for clinician review.
 */
export default function AssessmentSummary({ onSubmit, onEdit }) {
  const { selectedRegion, engineState, biodata, redFlags, setStep, setAssessmentTrace } =
    useAssessmentStore();

  const [isExpanded, setIsExpanded] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Get summary from engine state
  const summary = engineState ? getAssessmentSummary(engineState) : null;

  /**
   * HANDLE SUBMIT FOR ANALYSIS
   * ===========================
   * Prepares the assessment data and sends for AI temporal diagnosis.
   * Creates an assessment trace for clinician review.
   */
  const handleSubmitForAnalysis = async () => {
    if (!engineState || !biodata) {
      toast.error('Missing assessment data. Please restart the assessment.');
      return;
    }

    if (summary?.unansweredSafetyCount > 0) {
      toast.error(
        'Please answer all required safety questions before submitting your assessment.'
      );
      return;
    }

    setIsSubmitting(true);

    try {
      // Complete the engine state and prepare for AI analysis
      const completedState = completeAssessment(engineState);
      const aiPayload = prepareForAiAnalysis(completedState, biodata);

      /**
       * ASSESSMENT TRACE
       * =================
       * Store the full trace for clinician review.
       * This includes:
       * - All questions and answers
       * - Condition likelihood analysis
       * - Red flags detected
       * - Rule-out decisions
       * - Timestamps for audit
       */
      const assessmentTrace = {
        region: selectedRegion,
        biodata,
        questionsAnswered: completedState.answeredQuestions || [],
        conditionAnalysis: completedState.summary.rankedConditions,
        redFlags: completedState.redFlags,
        primarySuspicion: completedState.summary.primarySuspicion,
        differentialDiagnoses: completedState.summary.differentialDiagnoses,
        startedAt: completedState.startedAt,
        completedAt: completedState.completedAt,
        totalQuestions: (completedState.answeredQuestions || []).length,
      };

      setAssessmentTrace(assessmentTrace);

      // Call the parent onSubmit with prepared data
      if (onSubmit) {
        await onSubmit(aiPayload);
      }
    } catch (error) {
      console.error('Error preparing submission:', error);
      toast.error('Error preparing your assessment. Please try again.');
      setIsSubmitting(false);
    }
  };

  if (!summary) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <div className="text-center">
          <Loader2 className="text-primary mx-auto h-10 w-10 animate-spin" />
          <p className="text-muted-foreground mt-4">Loading summary...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      {/* Header */}
      <div className="text-center">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
          Assessment Progress
        </h1>
        <p className="text-muted-foreground mt-2">
          You&apos;ve completed the required questions. Your responses have been recorded
          for review.
        </p>
      </div>

      {/* Biodata Summary */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-4">
          <div className="flex items-center gap-3">
            <div className="bg-primary/10 rounded-full p-2">
              <User className="text-primary h-5 w-5" />
            </div>
            <div>
              <p className="font-medium">{biodata?.fullName}</p>
              <p className="text-muted-foreground text-sm">
                {biodata?.sex} • {biodata?.age != null ? `${biodata.age} yrs` : 'N/A'} •{' '}
                {biodata?.occupation}
                {biodata?.height != null && ` • ${biodata.height} m`}
                {biodata?.weight != null && ` • ${biodata.weight} kg`}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Region Info */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="bg-primary/10 rounded-full p-2">
                <ClipboardList className="text-primary h-5 w-5" />
              </div>
              <div>
                <p className="font-medium">Assessment Region</p>
                <p className="text-primary text-sm font-semibold uppercase">
                  {summary.title || selectedRegion}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold">{summary.answeredCount}</p>
              <p className="text-muted-foreground text-xs">
                Questions Answered
                {summary.questionsSkipped?.length > 0 &&
                  ` • ${summary.questionsSkipped.length} Skipped`}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      {summary.unansweredSafetyCount > 0 && (
        <Card className="border-2 border-amber-300 bg-amber-50/70 dark:border-amber-800 dark:bg-amber-950/30">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="text-sm">
                <p className="font-bold text-amber-900 dark:text-amber-200">
                  Safety Screening Incomplete
                </p>
                <p className="mt-1 text-amber-800 dark:text-amber-300">
                  {summary.unansweredSafetyCount} required safety question
                  {summary.unansweredSafetyCount === 1 ? ' remains' : 's remain'}{' '}
                  unanswered. Return to the questionnaire to complete urgent screening
                  before submitting.
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Urgent Safety Findings & Clinical Guidance */}
      {(redFlags.length > 0 || summary.redFlagsDetected?.length > 0) && (
        <Card className="border-2 border-red-300 bg-red-50/80 dark:border-red-900 dark:bg-red-950/30">
          <CardContent className="p-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-600 dark:text-red-400" />
              <div>
                <p className="font-bold text-red-900 dark:text-red-200">
                  Urgent Clinical Symptoms Flagged — Seek Prompt Medical Evaluation
                </p>
                <p className="mt-1 text-sm text-red-800 dark:text-red-300">
                  Your responses indicate urgent warning signs. Do not wait for routine
                  follow-up if you have acute trauma, inability to bear weight, severe or
                  worsening pain, fever, numbness, or progressive weakness — seek urgent
                  medical or emergency care promptly.
                </p>
                <ul className="mt-3 space-y-1.5">
                  {summary.redFlagsDetected.map((flag, index) => (
                    <li
                      key={index}
                      className="flex gap-2 text-sm font-medium text-red-900 dark:text-red-200"
                    >
                      <span className="text-red-500">•</span>
                      <span>{flag.redFlagText || flag.question}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Questions & Answers List */}
      <Card className="border-2 border-slate-100 dark:border-slate-800">
        <CardContent className="p-0">
          {/* Collapsible Header */}
          <button
            type="button"
            onClick={() => setIsExpanded(!isExpanded)}
            className="flex w-full items-center justify-between p-4 text-left hover:bg-slate-50 dark:hover:bg-slate-900"
          >
            <span className="font-medium">View All Answers</span>
            {isExpanded ? (
              <ChevronUp className="h-5 w-5" />
            ) : (
              <ChevronDown className="h-5 w-5" />
            )}
          </button>

          {/* Questions List */}
          {isExpanded && (
            <div className="divide-y divide-slate-100 border-t border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {summary.questionsAnswered.map((qa, index) => {
                const isExcludedPath =
                  qa.conditionContext &&
                  summary.conditionsRuledOut?.includes(qa.conditionContext);
                return (
                  <div key={qa.questionId || index} className="p-4">
                    {qa.conditionContext && (
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                          {qa.conditionContext}
                        </p>
                        {isExcludedPath && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                            Pathway Screened Out
                          </span>
                        )}
                      </div>
                    )}
                    <p className="text-muted-foreground text-sm">{qa.question}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 font-medium">
                      <CheckCircle2 className="inline h-4 w-4 shrink-0 text-green-500" />
                      <span>{qa.answer}</span>
                      {qa.isRedFlag && (
                        <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700 dark:bg-red-950/60 dark:text-red-300">
                          Safety Flag
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {summary.questionsSkipped && summary.questionsSkipped.length > 0 && (
                <div className="bg-slate-50/70 p-4 dark:bg-slate-900/40">
                  <p className="mb-3 text-xs font-bold tracking-wider text-slate-500 uppercase">
                    Skipped Optional Questions ({summary.questionsSkipped.length})
                  </p>
                  <div className="space-y-3">
                    {summary.questionsSkipped.map((sq, index) => {
                      const isExcludedPath =
                        sq.conditionContext &&
                        summary.conditionsRuledOut?.includes(sq.conditionContext);
                      return (
                        <div
                          key={sq.questionId || index}
                          className="rounded-lg border border-slate-200/80 bg-white p-3 dark:border-slate-800 dark:bg-slate-950/50"
                        >
                          {sq.conditionContext && (
                            <div className="mb-1 flex flex-wrap items-center gap-2">
                              <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">
                                {sq.conditionContext}
                              </p>
                              {isExcludedPath && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  Pathway Screened Out
                                </span>
                              )}
                            </div>
                          )}
                          <p className="text-muted-foreground text-sm">{sq.question}</p>
                          <p className="mt-1.5 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            Skipped
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Action Buttons */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          variant="outline"
          size="lg"
          onClick={() => setStep('questions')}
          disabled={isSubmitting}
          className="border-slate-200 font-bold dark:border-slate-800"
        >
          <ArrowLeft className="mr-2 h-5 w-5" />
          Back to Questions
        </Button>
        <Button
          size="lg"
          onClick={handleSubmitForAnalysis}
          disabled={isSubmitting || summary.unansweredSafetyCount > 0}
          className="bg-primary hover:bg-primary/90 flex-1 font-bold"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Submitting...
            </>
          ) : (
            <>
              <Send className="mr-2 h-5 w-5" />
              Submit for Review
            </>
          )}
        </Button>
      </div>

      {/* Disclaimer */}
      <p className="text-muted-foreground text-center text-xs">
        By submitting, you confirm that the information provided is accurate to the best
        of your knowledge. Your assessment will be reviewed by a qualified clinician.
      </p>
    </div>
  );
}
